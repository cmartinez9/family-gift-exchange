import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {saveItem} from "../../src/app/[locale]/lists/actions";
import {addFirstThing} from "../../src/app/[locale]/welcome/actions";
import type {Viewer} from "../../src/server/auth";
import type {items} from "../../src/server/db/schema";
import {getClaimDestination} from "../../src/server/lists/claims";
import {addListItem, editListItem, refreshListItem} from "../../src/server/lists/items";
import {listEvents} from "../../src/server/lists/list-events";
import type {LinkPreview} from "../../src/server/lists/link-preview";
import {signLinkDraft} from "../../src/server/lists/link-preview/draft";

type Item = typeof items.$inferSelect;
const server = vi.hoisted(() => ({
  requireViewer: vi.fn(), select: vi.fn(), insert: vi.fn(), update: vi.fn(), requireListItem: vi.fn(),
  resolve: vi.fn(), after: vi.fn(), locale: "en" as "en" | "es",
}));
vi.mock("server-only", () => ({}));
vi.mock("@/server/auth", () => ({requireViewer: server.requireViewer}));
vi.mock("@/server/auth/request", () => ({clearStaleBorrowedSession: vi.fn()}));
vi.mock("@/server/db/client", () => ({withFamily: async (_family: string, action: (tx: typeof server) => unknown) => action(server)}));
vi.mock("@/server/lists", async () => ({
  ...await import("../../src/server/lists/items"),
  ListError: (await import("../../src/server/lists/access")).ListError,
}));
vi.mock("@/server/lists/access", async (original) => ({
  ...await original<typeof import("../../src/server/lists/access")>(), requireListEditor: vi.fn(),
}));
vi.mock("@/server/lists/item-records", async (original) => ({
  ...await original<typeof import("../../src/server/lists/item-records")>(), requireListItem: server.requireListItem,
}));
vi.mock("@/server/lists/claims", () => ({getClaimDestination: vi.fn(), clearItemClaim: vi.fn()}));
vi.mock("@/server/lists/list-events", () => ({listEvents: {claimedItemChanged: vi.fn()}}));
vi.mock("@/server/lists/link-preview", async (original) => {
  const actual = await original<typeof import("../../src/server/lists/link-preview")>();
  return {
    ...actual, resolveLinkPreview: server.resolve,
    linkPreviewFromUrl: (input: string) => actual.linkPreviewFromUrl(input, {
      lookup: async () => [{address: "93.184.216.34", family: 4}],
      request: async () => { throw new Error("Saving must not fetch the store page"); },
    }),
  };
});
vi.mock("next/cache", () => ({revalidatePath: vi.fn()}));
vi.mock("next/navigation", () => ({redirect: vi.fn()}));
vi.mock("next/server", () => ({after: server.after}));
vi.mock("next-intl/server", async () => {
  const {createTranslator} = await import("next-intl");
  const messages = {en: (await import("../../messages/en.json")).default, es: (await import("../../messages/es.json")).default};
  return {
    getLocale: async () => server.locale,
    getTranslations: async (namespace: "lists") =>
      createTranslator({locale: server.locale, messages: messages[server.locale], namespace}),
  };
});

const ana: Viewer = {familyId: "family", personId: "ana", actingAs: "ana", sessionId: "session", isOrganizer: false};
const link = "https://www.uniqlo.com/us/en/products/E478965-000/00";
const preview: LinkPreview = {url: link, title: null, price: null, store: "UNIQLO", icon: "uniqlo", productId: "478965"};
let saved: Item | undefined;
let tasks: (() => Promise<void>)[];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("AUTH_SECRET", "synthetic-preview-test-key");
  server.locale = "en";
  saved = undefined;
  tasks = [];
  server.requireViewer.mockResolvedValue(ana);
  server.requireListItem.mockImplementation(async () => saved);
  server.resolve.mockResolvedValue(preview);
  server.after.mockImplementation((task: () => Promise<void>) => { tasks.push(task); });
  server.select.mockReturnValue({from: () => ({where: () => ({orderBy: () => ({limit: async () => []})})})});
  server.insert.mockReturnValue({values: (values: typeof items.$inferInsert) => ({returning: async () => {
    saved = {
      ...values, id: "item", note: values.note ?? null, url: values.url ?? null,
      imageKey: values.imageKey ?? null, price: values.price ?? null, store: values.store ?? null,
      starred: false, position: values.position ?? 0, preview: values.preview ?? null,
      copiedFromItemId: values.copiedFromItemId ?? null, createdAt: new Date(), updatedAt: new Date(), archivedAt: null,
    };
    return [saved];
  }})});
  server.update.mockReturnValue({set: (changes: Partial<Item>) => ({where: () => ({returning: async () => {
    saved = {...saved!, ...Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined))};
    return [saved];
  }})})});
});

afterEach(() => vi.unstubAllEnvs());

function linkForm(signed: boolean) {
  const form = new FormData();
  form.set("kind", "link");
  form.set("link", link);
  if (signed) form.set("draft", signLinkDraft(ana, link, preview)!);
  return form;
}

describe.each(["onboarding", "list"] as const)("saving from %s", (path) => {
  it.each([
    {locale: "en", title: "UNIQLO", signed: false},
    {locale: "es", title: "UNIQLO", signed: false},
    {locale: "en", title: "UNIQLO", signed: true},
    {locale: "es", title: "UNIQLO", signed: true},
  ] as const)("saves $locale fallback as the store's name alone with signed preview: $signed", async ({locale, title, signed}) => {
    server.locale = locale;
    const form = linkForm(signed);
    const result = path === "onboarding"
      ? await addFirstThing("ana", {}, form)
      : await saveItem("ana", null, "link", true, {}, form);
    expect(result).toEqual(path === "onboarding" ? {added: true, ...(!signed && {pictureComing: true})} : {status: "saved"});
    expect(saved).toMatchObject({ownerId: "ana", title, store: "UNIQLO", url: link, preview: {untitled: title}});
    expect(server.resolve).not.toHaveBeenCalled();
    expect(tasks).toHaveLength(signed ? 0 : 1);
    for (const task of tasks) await task();
    expect(saved).toMatchObject({title, preview: {untitled: title}});
  });
});

it.each([
  {locale: "en", title: "UNIQLO", submittedTitle: undefined, pending: false},
  {locale: "es", title: "UNIQLO", submittedTitle: "Crew Neck T-Shirt", pending: false},
  {locale: "en", title: "UNIQLO", submittedTitle: "Crew Neck T-Shirt", pending: true},
] as const)("replaces an automatic title on a new unnamed link ($locale, pending: $pending)", async ({locale, title, submittedTitle, pending}) => {
  server.locale = locale;
  const previous = {...preview, url: "https://www.uniqlo.com/us/en/products/E422992-000/00", title: "Crew Neck T-Shirt", productId: "422992"};
  await addListItem(ana, "ana", {kind: "link", link: previous.url}, {
    resolve: async () => previous,
    ...(pending && {later: server.after, readLink: async () => previous}),
  });
  const form = linkForm(true);
  if (submittedTitle) form.set("title", submittedTitle);
  await expect(saveItem("ana", saved!.id, "link", true, {}, form)).resolves.toEqual({status: "saved"});
  expect(saved).toMatchObject({title, url: link, preview: {untitled: title}});
  await refreshListItem(ana, "ana", saved!.id, {resolve: async () => ({...preview, title: "Soft Knit Fleece Jacket"})});
  expect(saved?.title).toBe("Soft Knit Fleece Jacket");
});

it("leaves an item saved as \"Something from UNIQLO\" alone and tells no one when a refresh still finds no name", async () => {
  await addListItem(ana, "ana", {kind: "link", link}, {resolve: async () => preview});
  saved = {...saved!, title: "Something from UNIQLO", preview: {...saved!.preview, untitled: "Something from UNIQLO"}};
  vi.mocked(getClaimDestination).mockResolvedValueOnce("ben");
  await refreshListItem(ana, "ana", saved.id, {resolve: async () => preview});
  expect(saved).toMatchObject({title: "Something from UNIQLO", preview: {untitled: "Something from UNIQLO"}});
  expect(listEvents.claimedItemChanged).not.toHaveBeenCalled();
  await editListItem(ana, "ana", saved.id, {title: "Fleece for Leo"});
  expect(listEvents.claimedItemChanged).toHaveBeenCalledOnce();
});

it.each([
  {originalTitle: "Leo's sweater", submittedTitle: undefined},
  {originalTitle: "Leo's sweater", submittedTitle: "A gift for Leo"},
  {originalTitle: undefined, submittedTitle: "A gift for Leo"},
])("preserves an owner's title when replacing a link ($submittedTitle)", async ({originalTitle, submittedTitle}) => {
  await addListItem(ana, "ana", {kind: "link", link: "https://shop.example/gift", title: originalTitle}, {
    resolve: async () => ({...preview, url: "https://shop.example/gift", title: "Sweater"}),
  });
  const form = linkForm(true);
  if (submittedTitle) form.set("title", submittedTitle);
  await expect(saveItem("ana", saved!.id, "link", true, {}, form)).resolves.toEqual({status: "saved"});
  expect(saved).toMatchObject({title: submittedTitle ?? originalTitle, url: link});
});
