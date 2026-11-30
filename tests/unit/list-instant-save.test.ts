import {beforeEach, expect, it, vi} from "vitest";
import type {Viewer} from "../../src/server/auth";

const server = vi.hoisted(() => ({
  requireViewer: vi.fn(), addListItem: vi.fn(), editListItem: vi.fn(), readLinkDraft: vi.fn(), after: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/server/auth", () => ({requireViewer: server.requireViewer}));
vi.mock("@/server/db/client", () => ({withFamily: vi.fn()}));
vi.mock("@/server/lists", async () => {
  const {ListError} = await import("../../src/server/lists/access");
  return {ListError, addListItem: server.addListItem, editListItem: server.editListItem};
});
vi.mock("@/server/lists/claims", () => ({}));
vi.mock("@/server/lists/link-preview", () => ({LinkError: class extends Error {code = "invalid-link";}}));
vi.mock("@/server/lists/link-preview/draft", () => ({readLinkDraft: server.readLinkDraft, signLinkDraft: vi.fn()}));
vi.mock("@/server/lists/photo-storage", () => ({MAX_PHOTO_INPUT: 4_000_000}));
vi.mock("next/cache", () => ({revalidatePath: vi.fn()}));
vi.mock("next/navigation", () => ({redirect: vi.fn()}));
vi.mock("next/server", () => ({after: server.after}));
const locale = vi.hoisted(() => ({current: "en" as "en" | "es"}));
vi.mock("next-intl/server", async () => {
  const {createTranslator} = await import("next-intl");
  const messages = {en: (await import("../../messages/en.json")).default, es: (await import("../../messages/es.json")).default};
  return {
    getLocale: async () => locale.current,
    getTranslations: async (namespace: "lists") =>
      createTranslator({locale: locale.current, messages: messages[locale.current], namespace}),
  };
});

const {saveItem} = await import("../../src/app/[locale]/lists/actions");
const ana: Viewer = {familyId: "family", personId: "ana", actingAs: "ana", sessionId: "session", isOrganizer: false};

function linkForm(draft?: string) {
  const form = new FormData();
  form.set("link", "https://www.target.com/p/fleece-robe/-/A-12345");
  form.set("title", "");
  if (draft) form.set("draft", draft);
  return form;
}

beforeEach(() => {
  vi.clearAllMocks();
  locale.current = "en";
  server.requireViewer.mockResolvedValue(ana);
});

it("saves a new link at once and reads its page after the response when no preview came first", async () => {
  server.readLinkDraft.mockReturnValue(undefined);
  await saveItem("ana", null, "link", false, {}, linkForm());
  expect(server.addListItem).toHaveBeenCalledWith(ana, "ana", expect.objectContaining({kind: "link"}), expect.objectContaining({later: server.after}));
});

it("uses a preview read ahead of time instead of reading the page again", async () => {
  const preview = {url: "https://www.target.com/p/fleece-robe/-/A-12345", title: "Robe", price: null, store: "Target", icon: "target"};
  server.readLinkDraft.mockReturnValue(preview);
  await saveItem("ana", null, "link", false, {}, linkForm("signed"));
  const services = server.addListItem.mock.calls[0][3];
  expect(services.later).toBeUndefined();
  await expect(services.resolve()).resolves.toBe(preview);
});

it.each([false, true])("distinguishes an explicitly cleared price from an untouched blank: %s", async (edited) => {
  server.readLinkDraft.mockReturnValue(undefined);
  const form = linkForm();
  form.set("title", "Target");
  form.set("price", "");
  form.set("priceEdited", String(edited));
  await saveItem("ana", null, "link", false, {}, form);
  expect(server.addListItem).toHaveBeenCalledWith(ana, "ana", expect.objectContaining({
    title: "Target", price: edited ? "" : undefined,
  }), expect.objectContaining({later: server.after}));
});

it.each(["en", "es"] as const)("leaves a link without a product name to its store's name alone in %s", async (language) => {
  locale.current = language;
  server.readLinkDraft.mockReturnValue(undefined);
  await saveItem("ana", null, "link", false, {}, linkForm());
  // No translated "Something from …": the item is named "UNIQLO" in every language (see addListItem).
  expect(server.addListItem.mock.calls[0][3]).not.toHaveProperty("untitled");
});
