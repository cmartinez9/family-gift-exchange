import {beforeEach, expect, it, vi} from "vitest";
import en from "../../messages/en.json";
import es from "../../messages/es.json";
import {DrawError} from "../../src/server/draw";
import {manage} from "../../src/app/[locale]/exchanges/actions";

const server = vi.hoisted(() => ({
  closeExchange: vi.fn(), revalidatePath: vi.fn(), locale: "en" as "en" | "es",
  viewer: {familyId: "family", personId: "organizer", actingAs: "organizer", isOrganizer: true, sessionId: "session"},
}));
vi.mock("@/server/auth", () => ({requireViewer: async () => server.viewer}));
vi.mock("@/server/lists", () => ({getWishlist: vi.fn()}));
vi.mock("@/server/messages", () => ({noteEmptyListViewed: vi.fn()}));
vi.mock("@/server/draw", () => ({
  closeExchange: server.closeExchange,
  DrawError: class extends Error {constructor(readonly code: string) { super(code); }},
}));
vi.mock("next/cache", () => ({revalidatePath: server.revalidatePath}));
vi.mock("next/navigation", () => ({redirect: vi.fn()}));
vi.mock("next-intl/server", async () => {
  const {createTranslator} = await import("next-intl");
  return {
    getLocale: async () => server.locale,
    getTranslations: async () => createTranslator({locale: server.locale, messages: server.locale === "en" ? en : es, namespace: "draw"}),
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  server.closeExchange.mockReset();
  server.locale = "en";
});

it.each(["en", "es"] as const)("refreshes stale gift-day labels after closeEarly before retrying (%s)", async (locale) => {
  server.locale = locale;
  server.closeExchange.mockRejectedValueOnce(new DrawError("closeEarly"));

  expect(await manage("exchange", {kind: "close"}, {}, new FormData())).toEqual({
    error: (locale === "en" ? en : es).draw.errors.closeEarly,
  });
  expect(server.closeExchange).toHaveBeenLastCalledWith(server.viewer, "exchange", {early: false});
  expect(server.revalidatePath).toHaveBeenCalledWith(`/${locale}/exchanges`, "layout");

  const confirmed = new FormData();
  confirmed.set("early", "1");
  expect(await manage("exchange", {kind: "close"}, {}, confirmed)).toEqual({feedback: (locale === "en" ? en : es).draw.closed});
  expect(server.closeExchange).toHaveBeenLastCalledWith(server.viewer, "exchange", {early: true});
});

it("leaves a failed close retryable without refreshing unrelated errors", async () => {
  server.closeExchange.mockRejectedValue(new DrawError("forbidden"));
  expect(await manage("exchange", {kind: "close"}, {}, new FormData())).toEqual({error: en.draw.errors.forbidden});
  expect(server.revalidatePath).not.toHaveBeenCalled();
});
