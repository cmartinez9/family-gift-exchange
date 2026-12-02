import {randomUUID} from "node:crypto";
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {beforeEach, describe, expect, it, vi} from "vitest";
import {copyItem} from "../../src/app/[locale]/lists/actions";
import type {items} from "../../src/server/db/schema";
import {ListError} from "../../src/server/lists/access";
import {copiedItem} from "../../src/server/lists/items";
import {copyListPhoto, localListPhotoStorage, storeListPhoto} from "../../src/server/lists/photo-storage";
import {PICTURE_WAIT_MS} from "../../src/server/lists/validation";

const server = vi.hoisted(() => ({requireViewer: vi.fn(), copyListItem: vi.fn(), redirect: vi.fn(), after: vi.fn()}));
vi.mock("server-only", () => ({}));
vi.mock("@/server/auth", () => ({requireViewer: server.requireViewer}));
vi.mock("@/server/auth/request", () => ({clearStaleBorrowedSession: vi.fn()}));
vi.mock("@/server/lists", async () => ({
  ListError: (await import("../../src/server/lists/access")).ListError, copyListItem: server.copyListItem,
}));
vi.mock("next/cache", () => ({revalidatePath: vi.fn()}));
vi.mock("next/navigation", () => ({redirect: server.redirect}));
vi.mock("next/server", () => ({after: server.after}));
vi.mock("next-intl/server", () => ({getLocale: async () => "es"}));

type Item = typeof items.$inferSelect;
const familyId = randomUUID();
const theirs = (values: Partial<Item> = {}): Item => ({
  familyId, id: randomUUID(), ownerId: randomUUID(), kind: "link", title: "Pour-over coffee set",
  note: "From the shop by the station", url: "https://gift.example.com/pour-over", imageKey: `wishlist/${familyId}/${randomUUID()}.webp`,
  price: "32.00", store: "gift.example.com", starred: false, position: 4,
  preview: {title: "Pour-over coffee set", price: "32.00", icon: "store", imageSource: "preview", iconKey: undefined},
  copiedFromItemId: null, createdAt: new Date(), updatedAt: new Date(), archivedAt: null, ...values,
});

describe("what a copy takes", () => {
  it("takes the name, price, note, store link and store as the form left them, with its own picture", () => {
    const source = theirs();
    const copy = copiedItem(source, {title: "Pour-over coffee set", note: "Mine in white", price: "32.00"}, {imageKey: "copy-key", upload: false});
    expect(copy).toEqual({
      kind: "link", title: "Pour-over coffee set", note: "Mine in white", price: "32.00",
      url: source.url, store: source.store, imageKey: "copy-key",
      preview: {
        title: "Pour-over coffee set", price: "32.00", icon: "store", brand: undefined, productId: undefined,
        iconKey: undefined, imageSource: "preview", titleEdited: false, priceEdited: false,
      },
    });
    // Nothing of theirs that is not the thing itself: no owner, place, mark or source link to show.
    for (const key of ["ownerId", "position", "id", "familyId", "copiedFromItemId", "starred", "archivedAt"]) {
      expect(copy).not.toHaveProperty(key);
    }
  });

  it("keeps their note and price when the form leaves them out, and drops a cleared note", () => {
    const source = theirs();
    expect(copiedItem(source, {}, {upload: false})).toMatchObject({note: source.note, price: "32.00", imageKey: null});
    expect(copiedItem(source, {note: null, price: null}, {upload: false})).toMatchObject({
      note: null, price: null, preview: {priceEdited: true},
    });
  });

  it("keeps a store-name-only link unnamed until a name is given", () => {
    const source = theirs({title: "Amazon", store: "Amazon", imageKey: null, preview: {untitled: "Amazon"}});
    expect(copiedItem(source, {title: ""}, {upload: false})).toMatchObject({
      title: "Amazon", preview: {untitled: "Amazon", titleEdited: false},
    });
    expect(copiedItem(source, {title: "Wool slippers"}, {upload: false})).toMatchObject({
      title: "Wool slippers", preview: {untitled: "Amazon", titleEdited: true},
    });
  });

  it("marks a chosen photo as an upload and keeps the favicon only without a picture", () => {
    const source = theirs();
    expect(copiedItem(source, {}, {imageKey: "mine", upload: true}).preview).toMatchObject({imageSource: "upload", iconKey: undefined});
    expect(copiedItem(source, {}, {iconKey: "icon", upload: false})).toMatchObject({imageKey: null, preview: {imageSource: undefined, iconKey: "icon"}});
  });

  it("writes in a written-in thing as a note, or a photo when it brings a picture", () => {
    const written = theirs({kind: "note", url: null, store: null, imageKey: null, preview: null});
    expect(copiedItem(written, {}, {upload: false})).toMatchObject({kind: "note", preview: null, url: null});
    expect(copiedItem(written, {}, {imageKey: "mine", upload: true})).toMatchObject({kind: "photo", imageKey: "mine"});
    expect(copiedItem(theirs({kind: "photo", url: null, store: null, preview: null}), {}, {upload: false})).toMatchObject({kind: "note"});
  });

  it("waits for its own picture only while theirs is still on its way and the store can be read later", () => {
    const now = Date.now();
    const waiting = theirs({imageKey: null, preview: {pending: now - 1000}});
    expect(copiedItem(waiting, {}, {upload: false}, true, now).preview).toMatchObject({pending: now});
    expect(copiedItem(waiting, {}, {upload: false}, false, now).preview).not.toHaveProperty("pending");
    expect(copiedItem(theirs({imageKey: null, preview: {pending: now - PICTURE_WAIT_MS - 1}}), {}, {upload: false}, true, now).preview)
      .not.toHaveProperty("pending");
  });
});

describe("copying a picture", () => {
  it("stores the family's picture independently and rejects a missing or foreign one", async () => {
    const root = await mkdtemp(join(tmpdir(), "fge-copy-photo-"));
    try {
      const store = localListPhotoStorage(root);
      const bytes = Buffer.from("picture bytes");
      const key = await storeListPhoto(store, familyId, bytes);
      const copy = await copyListPhoto(store, familyId, key);
      expect(copy).toMatch(new RegExp(`^wishlist/${familyId}/[0-9a-f-]+\\.webp$`));
      expect(copy).not.toBe(key);
      expect(Buffer.from((await store.get(copy!)) as Uint8Array)).toEqual(bytes);
      await store.remove(key);
      expect(Buffer.from((await store.get(copy!)) as Uint8Array)).toEqual(bytes);
      await expect(copyListPhoto(store, familyId, key)).rejects.toMatchObject({code: "storage-unavailable"});
      await expect(copyListPhoto(store, randomUUID(), copy!)).rejects.toMatchObject({code: "storage-unavailable"});
    } finally {
      await rm(root, {recursive: true, force: true});
    }
  });
});

describe("the add-to-my-list action", () => {
  const viewer = {familyId, personId: "clover", actingAs: "clover", sessionId: "session", isOrganizer: false};
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [name, value] of Object.entries(fields)) data.set(name, value);
    return data;
  };

  beforeEach(() => {
    vi.resetAllMocks();
    server.requireViewer.mockResolvedValue(viewer);
  });

  it("refuses a borrowed sign-in through requireViewer, as every list action does", async () => {
    server.requireViewer.mockRejectedValue(new Error("redirect:/es/welcome/borrowed"));
    await expect(copyItem("clover", "item", {}, form({title: "Scarf"}))).rejects.toThrow("redirect:/es/welcome/borrowed");
    expect(server.requireViewer).toHaveBeenCalledWith();
    expect(server.copyListItem).not.toHaveBeenCalled();
  });

  it("refuses a page opened while acting for someone else", async () => {
    await expect(copyItem("pip", "item", {}, form({}))).resolves.toEqual({error: "forbidden"});
    expect(server.copyListItem).not.toHaveBeenCalled();
  });

  it("saves the form's fields and returns to their list with the toast and its Undo", async () => {
    server.copyListItem.mockResolvedValue({item: {id: "copy"}, sourceOwnerId: "HAZEL", created: true});
    await copyItem("clover", "item", {}, form({title: "Scarf", price: "12", note: "Green, please"}));
    expect(server.copyListItem).toHaveBeenCalledWith(viewer, "item", {title: "Scarf", price: "12", note: "Green, please", upload: undefined}, {later: server.after});
    expect(server.redirect).toHaveBeenCalledWith("/es/lists/hazel?done=copied&copy=copy");
    server.copyListItem.mockResolvedValue({item: {id: "copy"}, sourceOwnerId: "hazel", created: false});
    await copyItem("clover", "item", {}, form({}));
    expect(server.redirect).toHaveBeenLastCalledWith("/es/lists/hazel");
  });

  it("returns to Your person when the copy started there, including an existing copy", async () => {
    const exchangeId = randomUUID();
    for (const created of [true, false]) {
      server.copyListItem.mockResolvedValue({item: {id: "copy"}, sourceOwnerId: "hazel", created});
      await copyItem("clover", "item", {}, form({exchangeId}));
      expect(server.redirect).toHaveBeenLastCalledWith(`/es/exchanges/${exchangeId}${created ? "?done=copied&copy=copy" : ""}`);
    }
  });

  it.each(["https://other.example.com/", "../../other", "bad-id"])("ignores an invalid return destination (%s)", async (exchangeId) => {
    server.copyListItem.mockResolvedValue({item: {id: "copy"}, sourceOwnerId: "hazel", created: true});
    await copyItem("clover", "item", {}, form({exchangeId}));
    expect(server.redirect).toHaveBeenLastCalledWith("/es/lists/hazel?done=copied&copy=copy");
  });

  it("reports a refusal in words", async () => {
    server.copyListItem.mockRejectedValue(new ListError("invalid-item"));
    await expect(copyItem("clover", "item", {}, form({price: "lots"}))).resolves.toEqual({error: "invalid-item"});
  });
});
