// @vitest-environment jsdom
import {act, type ReactNode} from "react";
import {createRoot, type Root} from "react-dom/client";
import {NextIntlClientProvider} from "next-intl";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import en from "../../messages/en.json";
import es from "../../messages/es.json";
import {BackTrailScope, resetTrail} from "../../src/components/ui/back-trail";
import {renderServerTree} from "../helpers/render-server";

const {createExchange, organizerExchange, redirect, push, navigation, viewer} = vi.hoisted(() => ({
  createExchange: vi.fn(), organizerExchange: vi.fn(), push: vi.fn(),
  redirect: vi.fn((href: string) => { throw new Error(href); }),
  navigation: {locale: "en" as "en" | "es", pathname: "", search: ""},
  viewer: {familyId: "family", personId: "organizer", actingAs: "organizer", isOrganizer: true, sessionId: "session"},
}));
vi.mock("next/navigation", () => ({
  redirect, notFound: () => { throw new Error("not found"); },
  usePathname: () => navigation.pathname, useSearchParams: () => new URLSearchParams(navigation.search),
}));
vi.mock("next/cache", () => ({revalidatePath: vi.fn()}));
vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", async () => {
  const {createTranslator} = await import("next-intl");
  return {getLocale: async () => navigation.locale, getFormatter: async () => ({}),
    getTranslations: async (namespace: keyof typeof en) => createTranslator({
      locale: navigation.locale, messages: navigation.locale === "en" ? en : es, namespace,
    })};
});
vi.mock("@/server/auth", () => ({requireViewer: async () => viewer}));
vi.mock("@/server/auth/families", () => ({readiness: vi.fn()}));
vi.mock("@/server/db/client", () => ({withFamily: vi.fn()}));
vi.mock("@/server/draw", () => ({createExchange, organizerExchange, DrawError: class extends Error {}}));
vi.mock("@/server/lists", () => ({getWishlist: vi.fn(), listFamilyWishlists: vi.fn()}));
vi.mock("@/server/messages", () => ({
  noteEmptyListViewed: vi.fn(), needsNudge: vi.fn(), nudgedToday: vi.fn(), organizerNudgeNeeds: vi.fn(),
}));
vi.mock("../../src/app/[locale]/family/actions", () => ({addNames: vi.fn()}));
vi.mock("../../src/app/[locale]/exchanges/nudge-actions", () => ({nudgePerson: vi.fn(), remindUnopenedPeople: vi.fn()}));
vi.mock("../../src/app/[locale]/lists/actions", () => ({saveItem: vi.fn()}));
vi.mock("../../src/app/[locale]/lists/data", () => ({
  loadWishlist: async () => ({owner: {id: "organizer", name: "Organizer"}}),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({href, children}: {href: string; children: ReactNode}) => <a href={href} onClick={(event) => {
    event.preventDefault();
    push(href);
  }}>{children}</a>,
  useRouter: () => ({push}),
}));

const {default: NewExchangePage} = await import("../../src/app/[locale]/exchanges/new/page");
const {default: PeoplePage} = await import("../../src/app/[locale]/exchanges/[exchangeId]/manage/people/page");
const {create} = await import("../../src/app/[locale]/exchanges/actions");
const {default: NewItemPage} = await import("../../src/app/[locale]/lists/[personId]/items/new/page");
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  resetTrail();
  redirect.mockClear();
  push.mockClear();
  createExchange.mockReset().mockResolvedValue({id: "exchange"});
  organizerExchange.mockReset().mockResolvedValue({
    exchange: {id: "exchange", name: "Christmas", version: 0, status: "open"}, people: [],
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function show(href: string, node: ReactNode) {
  const url = new URL(href, "https://gift.example");
  navigation.pathname = url.pathname;
  navigation.search = url.search;
  const tree = await renderServerTree(node);
  await act(async () => root.render(<NextIntlClientProvider locale={navigation.locale}
    messages={navigation.locale === "en" ? en : es} timeZone="UTC">
    <BackTrailScope scope="organizer">{tree}</BackTrailScope>
  </NextIntlClientProvider>));
}

it.each(["en", "es"] as const)("returns from the %s roster to the existing editor after creating an exchange", async (locale) => {
  navigation.locale = locale;
  await show(`/${locale}/exchanges/new`, await NewExchangePage());
  const form = container.querySelector("form")!;
  const data = new FormData(form);
  data.set("name", "Christmas");
  const destination = `/${locale}/exchanges/exchange/manage/people`;
  await expect(create({}, data)).rejects.toThrow(destination);
  expect(createExchange).toHaveBeenCalledExactlyOnceWith(viewer, expect.objectContaining({name: "Christmas"}));
  expect(redirect).toHaveBeenCalledExactlyOnceWith(destination);
  await show(redirect.mock.calls[0][0], await PeoplePage({params: Promise.resolve({exchangeId: "exchange"})}));
  const messages = locale === "en" ? en : es;
  expect(container.querySelector("h1")?.textContent).toBe(messages.draw.setup.peopleTitle);
  const back = container.querySelector<HTMLAnchorElement>("[data-back-row] a")!;
  expect(back.getAttribute("href")).toBe("/exchanges/exchange/manage");
  expect(back.textContent).toContain(messages.draw.setup.steps.exchange);
  await act(async () => back.click());
  expect(push).toHaveBeenCalledExactlyOnceWith("/exchanges/exchange/manage");
});

it.each(["en", "es"] as const)("returns from manual entry to the %s link-entry screen", async (locale) => {
  navigation.locale = locale;
  const linkEntry = "/lists/organizer/items/new?kind=link";
  await show(`/${locale}${linkEntry}`, await NewItemPage({
    params: Promise.resolve({personId: "organizer"}), searchParams: Promise.resolve({kind: "link"}),
  }));
  const messages = locale === "en" ? en : es;
  const alternative = [...container.querySelectorAll<HTMLAnchorElement>("a")]
    .find((link) => link.textContent === messages.lists.enterYourself)!;
  await act(async () => alternative.click());
  expect(push).toHaveBeenCalledExactlyOnceWith("/lists/organizer/items/new?kind=note");
  await show(`/${locale}${push.mock.calls[0][0]}`, await NewItemPage({
    params: Promise.resolve({personId: "organizer"}), searchParams: Promise.resolve({kind: "note"}),
  }));
  expect(container.querySelector("h1")?.textContent).toBe(messages.lists.newNote);
  const back = container.querySelector<HTMLAnchorElement>("[data-back-row] a")!;
  expect(back.getAttribute("href")).toBe(linkEntry);
  expect(back.textContent).toContain(messages.lists.newLink);
  push.mockClear();
  await act(async () => back.click());
  expect(push).toHaveBeenCalledExactlyOnceWith(linkEntry);
});
