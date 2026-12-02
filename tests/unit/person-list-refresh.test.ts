import {beforeEach, expect, it, vi} from "vitest";
import en from "../../messages/en.json";

const {getWishlist, revalidatePath, revealMyPerson, myPerson, noteEmptyListViewed, viewer} = vi.hoisted(() => ({
  getWishlist: vi.fn(), revalidatePath: vi.fn(), revealMyPerson: vi.fn(), myPerson: vi.fn(), noteEmptyListViewed: vi.fn(),
  viewer: {familyId: "family", personId: "member", actingAs: "member", isOrganizer: false, sessionId: "session"},
}));
vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", async () => {
  const {createTranslator} = await import("next-intl");
  return {getLocale: async () => "en",
    getTranslations: async (namespace: keyof typeof en) => createTranslator({locale: "en", messages: en, namespace})};
});
vi.mock("next/cache", () => ({revalidatePath}));
vi.mock("next/navigation", () => ({redirect: vi.fn()}));
vi.mock("@/server/auth", () => ({requireViewer: async () => viewer}));
vi.mock("@/server/lists", () => ({getWishlist}));
vi.mock("@/server/draw", () => ({revealMyPerson, myPerson}));
vi.mock("@/server/messages", () => ({noteEmptyListViewed}));

import {readPersonList, reveal} from "../../src/app/[locale]/exchanges/actions";
import {loadOpenedPerson} from "../../src/app/[locale]/exchanges/person-list";

beforeEach(() => {
  getWishlist.mockReset();
  revalidatePath.mockReset();
  revealMyPerson.mockReset();
  myPerson.mockReset().mockResolvedValue({recipientId: "alex", version: 1});
  noteEmptyListViewed.mockReset().mockResolvedValue(true);
});

it("reads the known recipient's current wishlist with the authenticated viewer without revealing again", async () => {
  getWishlist.mockResolvedValue({owner: {name: "Alex", noClothes: false}, sizes: [{kind: "tops", value: "M"}], about: {likes: "Hiking"},
    items: [{id: "scarf", title: "Blue scarf", store: null, price: "20.00", note: null, hasPhoto: true, hasIcon: false}]});
  expect(await readPersonList("alex")).toEqual({sizes: "Tops M", about: [{field: "likes", value: "Hiking"}], items: [
    {id: "scarf", title: "Blue scarf", store: null, price: "20.00", note: null, photo: "photo"},
  ]});
  expect(getWishlist).toHaveBeenCalledWith(viewer, "alex");
  expect(revealMyPerson).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("returns no replacement list when authorized wishlist access fails", async () => {
  getWishlist.mockRejectedValue(new Error("unavailable"));
  expect(await readPersonList("alex")).toBeUndefined();
  expect(revealMyPerson).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("preserves an extra size even when it is the only saved size", async () => {
  getWishlist.mockResolvedValue({owner: {name: "Alex", noClothes: false}, sizes: [{kind: "other", value: "Ring size 7"}], about: {}, items: []});
  expect(await readPersonList("alex")).toEqual({sizes: `${en.lists.size.other} Ring size 7`, about: [], items: []});
});

it("keeps extra sizes alongside clothing and localized shoe sizes", async () => {
  getWishlist.mockResolvedValue({owner: {name: "Alex", noClothes: false}, sizes: [
    {kind: "tops", value: "M"}, {kind: "shoeSystem", value: "us-men"}, {kind: "shoes", value: "10"}, {kind: "other", value: "Ring size 7"},
  ], about: {}, items: []});
  expect((await readPersonList("alex"))?.sizes).toBe(`Tops M · ${en.lists.size.shoes} 10 (${en.lists.shoe["us-men"]}) · ${en.lists.size.other} Ring size 7`);
});

it.each(["reveal", "revisit"] as const)("requests the existing empty-list nudge after an authorized %s", async (entry) => {
  const list = {owner: {name: "Alex", noClothes: false}, sizes: [], about: {}, items: []};
  getWishlist.mockResolvedValue(list);
  if (entry === "reveal") {
    revealMyPerson.mockResolvedValue({person: {id: "alex", displayName: "Alex"}});
    expect(await reveal({id: "exchange", subject: viewer.actingAs, version: 1})).toMatchObject({personId: "alex", nudged: true});
  } else {
    expect(await loadOpenedPerson(viewer, "exchange", 1)).toEqual({id: "alex", name: "Alex", list: {items: [], sizes: null, about: []}, nudged: true});
    expect(myPerson).toHaveBeenCalledWith(viewer, "exchange");
  }
  expect(getWishlist).toHaveBeenCalledWith(viewer, "alex");
  expect(noteEmptyListViewed).toHaveBeenCalledExactlyOnceWith(viewer, "exchange", "alex");
});

it.each([null, {recipientId: null, version: 1}, {recipientId: "alex", version: 2}])("does not load or nudge an unavailable current recipient (%j)", async (assignment) => {
  myPerson.mockResolvedValue(assignment);
  expect(await loadOpenedPerson(viewer, "exchange", 1)).toBeNull();
  expect(getWishlist).not.toHaveBeenCalled();
  expect(noteEmptyListViewed).not.toHaveBeenCalled();
});

it("does not request a nudge when authorized list access fails", async () => {
  getWishlist.mockRejectedValue(new Error("forbidden"));
  expect(await loadOpenedPerson(viewer, "exchange", 1)).toBeNull();
  expect(noteEmptyListViewed).not.toHaveBeenCalled();
});

it("does not request a nudge for a populated recipient list", async () => {
  getWishlist.mockResolvedValue({owner: {name: "Alex", noClothes: false}, sizes: [], about: {}, items: [
    {id: "scarf", title: "Blue scarf", store: null, price: null, note: null, hasPhoto: false, hasIcon: false},
  ]});
  const opened = await loadOpenedPerson(viewer, "exchange", 1);
  expect(opened?.list.items).toHaveLength(1);
  expect(opened?.nudged).toBe(false);
  expect(noteEmptyListViewed).not.toHaveBeenCalled();
});

it("still opens the person if the nudge request fails", async () => {
  getWishlist.mockResolvedValue({owner: {name: "Alex", noClothes: false}, sizes: [], about: {}, items: []});
  noteEmptyListViewed.mockRejectedValue(new Error("unavailable"));
  expect(await loadOpenedPerson(viewer, "exchange", 1)).toMatchObject({name: "Alex", nudged: false});
});

it("carries the acting list and saved-copy state to Your person", async () => {
  getWishlist.mockResolvedValue({owner: {name: "Alex", noClothes: false}, sizes: [], about: {}, addsTo: {id: "member", name: null}, items: [
    {id: "scarf", title: "Blue scarf", store: null, price: null, note: null, hasPhoto: false, hasIcon: false, onMyList: true, myCopyId: "copy"},
  ]});
  expect(await readPersonList("alex")).toMatchObject({addsTo: {id: "member", name: null}, items: [{id: "scarf", onMyList: true, myCopyId: "copy"}]});
});
