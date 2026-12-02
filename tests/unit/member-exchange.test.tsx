// @vitest-environment jsdom
import {act, type ReactNode} from "react";
import {createRoot, type Root} from "react-dom/client";
import {NextIntlClientProvider} from "next-intl";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import en from "../../messages/en.json";
import es from "../../messages/es.json";
import {renderServerTree} from "../helpers/render-server";

const {memberDrawStatus, listOwnQuestions, reveal, readPersonList, loadOpenedPerson, settings, viewer} = vi.hoisted(() => ({
  memberDrawStatus: vi.fn(), listOwnQuestions: vi.fn(), reveal: vi.fn(), readPersonList: vi.fn(), loadOpenedPerson: vi.fn(),
  settings: {locale: "en" as "en" | "es"},
  viewer: {familyId: "family", personId: "member", actingAs: "member", isOrganizer: false, sessionId: "session"},
}));
vi.mock("next-intl/server", async () => {
  const {createFormatter, createTranslator} = await import("next-intl");
  return {
    getLocale: async () => settings.locale,
    getFormatter: async () => createFormatter({locale: settings.locale, timeZone: "America/Chicago"}),
    getTranslations: async (namespace: keyof typeof en) => createTranslator({locale: settings.locale,
      messages: settings.locale === "en" ? en : es, namespace}),
  };
});
vi.mock("next/navigation", async (importOriginal) => ({...await importOriginal<typeof import("next/navigation")>(), notFound: () => { throw new Error("not found"); }}));
vi.mock("../../src/app/[locale]/lists/actions", () => ({undoCopyItem: vi.fn()}));
vi.mock("@/server/auth", () => ({requireViewer: async () => viewer}));
vi.mock("@/server/draw", () => ({memberDrawStatus, listOwnQuestions, NEW_PERSON_REQUESTS: false, DrawError: class extends Error {}}));
vi.mock("../../src/app/[locale]/exchanges/actions", () => ({reveal, readPersonList, memberAction: vi.fn()}));
vi.mock("../../src/app/[locale]/exchanges/person-list", () => ({loadOpenedPerson}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({href, children, ...rest}: {href: string; children: ReactNode}) => <a href={href} {...rest}>{children}</a>,
  useRouter: () => ({push: vi.fn()}),
}));

const {default: MemberExchangePage} = await import("../../src/app/[locale]/exchanges/[exchangeId]/page");
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({matches: true, addEventListener() {}, removeEventListener() {}}));
  Element.prototype.animate ??= function () { return {cancel() {}, onfinish: null} as unknown as Animation; };
  Element.prototype.getAnimations ??= () => [];
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  HTMLDialogElement.prototype.close ??= function () { this.open = false; };
  reveal.mockReset().mockResolvedValue({personName: "Alex", personId: "alex", list: {items: [], sizes: null, about: []}});
  readPersonList.mockReset().mockResolvedValue(undefined);
  loadOpenedPerson.mockReset().mockResolvedValue(null);
  settings.locale = "en";
  viewer.actingAs = viewer.personId;
  listOwnQuestions.mockResolvedValue({version: 1, incoming: [], outgoing: []});
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function button(text: string) {
  return [...container.querySelectorAll("button")].find((element) => element.textContent?.trim() === text)!;
}

/** Asking your person opens the family's questions with them picked: questions live on lists now. */
function askLink(text: string) {
  return [...container.querySelectorAll("a")].find((element) => element.textContent?.trim() === text)?.getAttribute("href");
}

async function renderPage(searchParams: {answer?: string; fixed?: string} = {}) {
  const tree = await renderServerTree(await MemberExchangePage({params: Promise.resolve({exchangeId: "exchange"}), searchParams: Promise.resolve(searchParams)}));
  await act(async () => root.render(<NextIntlClientProvider locale={settings.locale} messages={settings.locale === "en" ? en : es}
    timeZone="America/Chicago">{tree}</NextIntlClientProvider>));
}

function expectFacts(locale: "en" | "es") {
  const messages = locale === "en" ? en : es;
  const details = container.querySelector(`section[aria-label="${messages.draw.detailsTitle}"]`)!;
  expect(details).not.toBeNull();
  expect(details.textContent).toContain(messages.draw.giftDay);
  expect(details.textContent).toContain(messages.draw.setup.listsReadyBy);
  for (const date of ["2026-12-24", "2026-12-05"]) {
    expect(details.querySelector(`time[datetime="${date}"]`)?.textContent).toBe(
      new Intl.DateTimeFormat(locale, {dateStyle: "full", timeZone: "UTC"}).format(new Date(`${date}T00:00:00Z`)));
  }
  expect(details.querySelector('time[datetime="19:30"]')?.textContent).toBe(
    new Intl.DateTimeFormat(locale, {timeStyle: "short", timeZone: "UTC"}).format(new Date("2000-01-01T19:30:00Z")));
  expect(details.textContent).toContain("Community Hall");
  expect(details.querySelector("button, input, a")).toBeNull();
}

it.each([
  ["en", false], ["en", true], ["es", false], ["es", true],
] as const)("keeps saved schedule facts on a %s member's drawn exchange (seen: %s)", async (locale, seen) => {
  settings.locale = locale;
  reveal.mockResolvedValue({personName: "Alex", personId: "alex", list: {sizes: null, about: [], items: [
    {id: "scarf", title: "Blue scarf", store: null, price: null, photo: null, note: null}]}});
  loadOpenedPerson.mockResolvedValue({id: "alex", name: "Alex", list: {sizes: null, about: [], items: [
    {id: "scarf", title: "Blue scarf", store: null, price: null, photo: null, note: null}]}});
  memberDrawStatus.mockResolvedValue({status: "ready", seen, canReport: false, subjectName: "Sam",
    exchange: {id: "exchange", name: "Christmas", version: 1, status: "drawn", giftDay: "2026-12-24",
      giftTime: "19:30:00", listDeadline: "2026-12-05", place: "Community Hall", budgetAmount: "50.00"}});
  await renderPage();
  if (seen) expectFacts(locale);
  else expect(container.querySelector(`section[aria-label="${(locale === "en" ? en : es).draw.detailsTitle}"]`)).toBeNull();
  expect(reveal).not.toHaveBeenCalled();
  const messages = locale === "en" ? en : es;
  if (!seen) {
    expect(loadOpenedPerson).not.toHaveBeenCalled();
    await act(async () => button(messages.draw.person.revealTap).click());
    await act(async () => button(messages.draw.person.seePage.replace("{name}", "Alex")).click());
  }
  expectFacts(locale);
  expect(container.querySelector('a[href="/lists/alex"]')).not.toBeNull();
  expect(container.querySelector('a[href*="/manage"]')).toBeNull();
  expect(memberDrawStatus).toHaveBeenLastCalledWith(viewer, "exchange");
  // questions are read in the reader's language
  expect(listOwnQuestions).toHaveBeenLastCalledWith(viewer, "exchange", locale);
});

it("refreshes an open recipient's list on a route refresh while keeping new assignments gated", async () => {
  const state = {status: "ready", seen: true, canReport: false, subjectName: "Sam",
    exchange: {id: "exchange", name: "Christmas", version: 1, budgetAmount: "50.00"}};
  memberDrawStatus.mockResolvedValue(state);
  loadOpenedPerson.mockResolvedValue({id: "alex", name: "Alex", list: {items: [], sizes: null, about: []}});
  await renderPage();
  await renderPage();
  expect(reveal).not.toHaveBeenCalled();
  expect(readPersonList).not.toHaveBeenCalled();
  const empty = en.draw.person.emptyTitle.replace("{name}", "Alex");
  expect(container.textContent).toContain(empty);
  loadOpenedPerson.mockResolvedValue({id: "alex", name: "Alex", list: {sizes: "Tops M", about: [{field: "likes", value: "Hiking"}], items: [
    {id: "scarf", title: "Blue scarf", store: null, price: null, photo: null, note: null},
  ]}});
  await renderPage();
  expect(container.textContent).toContain("Blue scarf");
  expect(container.textContent).toContain("Tops M");
  expect(container.textContent).not.toContain(empty);
  expect(askLink(en.draw.person.ask.replace("{name}", "Alex"))).toBe("/lists/questions?ask=alex");
  expect(readPersonList).not.toHaveBeenCalled();
  expect(loadOpenedPerson).toHaveBeenCalledTimes(3);
  expect(reveal).not.toHaveBeenCalled();
  memberDrawStatus.mockResolvedValue({...state, seen: false, exchange: {...state.exchange, version: 2}});
  listOwnQuestions.mockResolvedValue({version: 2, incoming: [], outgoing: []});
  await renderPage();
  expect(container.querySelector('a[href="/lists/alex"]')).toBeNull();
  expect(container.textContent).not.toContain("Blue scarf");
  expect(readPersonList).not.toHaveBeenCalled();
  expect(loadOpenedPerson).toHaveBeenCalledTimes(3);
  expect(reveal).not.toHaveBeenCalled();
});

it("leaves helping mode context to the shared layout", async () => {
  viewer.actingAs = "dependent";
  memberDrawStatus.mockResolvedValue({status: "ready", seen: true, canReport: false, subjectName: "Tito",
    exchange: {id: "exchange", name: "Christmas", version: 1, budgetAmount: null}});
  loadOpenedPerson.mockResolvedValue({id: "alex", name: "Alex", list: {items: [], sizes: null, about: []}});
  await renderPage();
  expect(container.querySelector("[data-mode-banner]")).toBeNull();
  expect(container.querySelector("[data-mode-banner]")).toBeNull();
  expect(container.querySelector("h1")?.textContent).toContain("Alex");
});

it.each(["en", "es"] as const)("opens a seen person on direct entry and after answering, with asking and details, in %s", async (locale) => {
  settings.locale = locale;
  const messages = locale === "en" ? en : es;
  memberDrawStatus.mockResolvedValue({status: "ready", seen: true, canReport: true, subjectName: "Sam",
    exchange: {id: "exchange", name: "Christmas", version: 1, status: "locked", giftDay: "2026-12-24",
      giftTime: "19:30:00", listDeadline: "2026-12-05", place: "Community Hall", budgetAmount: "50.00"}});
  loadOpenedPerson.mockResolvedValue({id: "alex", name: "Alex", list: {items: [], sizes: null, about: []}});
  await renderPage({answer: "1"});
  expect(loadOpenedPerson).not.toHaveBeenCalled();
  expect(container.textContent).not.toContain("Alex");
  await renderPage();
  expect(loadOpenedPerson).toHaveBeenCalledWith(viewer, "exchange", 1);
  expect(reveal).not.toHaveBeenCalled();
  expect(readPersonList).not.toHaveBeenCalled();
  expect(container.querySelector("main")?.getAttribute("data-ground")).toBe("pine");
  expect(container.querySelector("h1")?.textContent).toContain("Alex");
  // an empty list is said once, with a way to ask, and no link to an empty wishlist
  expect(container.textContent).toContain(messages.draw.person.emptyTitle.replace("{name}", "Alex"));
  expect(askLink(messages.draw.person.askForIdeas.replace("{name}", "Alex"))).toBe("/lists/questions?ask=alex");
  expect(container.querySelector('a[href="/lists/alex"]')).toBeNull();
  // their sizes and About me are on this page too
  expect(container.querySelector("[data-person-about]")?.textContent).toContain(messages.lists.noSizes);
  expect(container.querySelector("[data-person-about]")?.textContent).toContain(messages.lists.noAbout);
  expectFacts(locale);
});

it.each(["en", "es"] as const)("shows the same empty-list hint right after the reveal and on a later visit in %s", async (locale) => {
  settings.locale = locale;
  const messages = locale === "en" ? en : es;
  const empty = {items: [], sizes: null, about: []};
  const state = {status: "ready", seen: false, canReport: false, subjectName: "Sam",
    exchange: {id: "exchange", name: "Christmas", version: 1, budgetAmount: null}};
  reveal.mockResolvedValue({personName: "Alex", personId: "alex", list: empty, nudged: true});
  memberDrawStatus.mockResolvedValue(state);
  await renderPage();
  await act(async () => button(messages.draw.person.revealTap).click());
  await act(async () => button(messages.draw.person.seePage.replace("{name}", "Alex")).click());
  expect(container.textContent).toContain(messages.draw.person.emptyHintNudge);
  await act(async () => root.unmount());
  root = createRoot(container);
  memberDrawStatus.mockResolvedValue({...state, seen: true});
  loadOpenedPerson.mockResolvedValue({id: "alex", name: "Alex", list: empty, nudged: true});
  await renderPage();
  expect(loadOpenedPerson).toHaveBeenCalledWith(viewer, "exchange", 1);
  expect(container.querySelector("h1")?.textContent).toContain("Alex");
  expect(container.textContent).toContain(messages.draw.person.emptyHintNudge);
});

it("keeps the person hidden when the authorized opened person cannot be loaded", async () => {
  memberDrawStatus.mockResolvedValue({status: "ready", seen: true, canReport: false, subjectName: "Sam",
    exchange: {id: "exchange", name: "Christmas", version: 1, budgetAmount: null}});
  await renderPage();
  expect(loadOpenedPerson).toHaveBeenCalledWith(viewer, "exchange", 1);
  expect(button(en.draw.reveal)).toBeDefined();
  expect(container.textContent).not.toContain("Alex");
});

it.each(["en", "es"] as const)("opens newly available recipient props after a failed list read in %s", async (locale) => {
  settings.locale = locale;
  const messages = locale === "en" ? en : es;
  memberDrawStatus.mockResolvedValue({status: "ready", seen: true, canReport: false, subjectName: "Sam",
    exchange: {id: "exchange", name: "Christmas", version: 1, budgetAmount: null}});
  await renderPage();
  expect(button(messages.draw.reveal)).toBeDefined();
  expect(container.textContent).not.toContain("Alex");
  loadOpenedPerson.mockResolvedValue({id: "alex", name: "Alex", list: {items: [], sizes: "Tops M", about: []}});
  await renderPage();
  expect(container.querySelector("h1")?.textContent).toContain("Alex");
  expect(container.textContent).toContain("Tops M");
  expect(askLink(messages.draw.person.askForIdeas.replace("{name}", "Alex"))).toBe("/lists/questions?ask=alex");
  expect(button(messages.draw.reveal)).toBeUndefined();
  expect(reveal).not.toHaveBeenCalled();
  expect(readPersonList).not.toHaveBeenCalled();
  loadOpenedPerson.mockResolvedValue({id: "alex", name: "Alex Rivera", list: {items: [], sizes: "Tops L", about: []}});
  await renderPage();
  expect(container.querySelector("h1")?.textContent).toContain("Alex Rivera");
  expect(container.textContent).toContain("Tops L");
  expect(container.textContent).not.toContain("Tops M");
  expect(askLink(messages.draw.person.askForIdeas.replace("{name}", "Alex Rivera"))).toBe("/lists/questions?ask=alex");
});

it.each(["en", "es"] as const)("offers the shared copy action and saved-copy line on Your person in %s", async (locale) => {
  settings.locale = locale;
  memberDrawStatus.mockResolvedValue({status: "ready", seen: true, canReport: false, subjectName: "Sam",
    exchange: {id: "exchange", name: "Christmas", version: 1, budgetAmount: null}});
  loadOpenedPerson.mockResolvedValue({id: "alex", name: "Alex", list: {sizes: null, about: [], addsTo: {id: "member", name: null}, items: [
    {id: "scarf", title: "Blue scarf", store: null, price: null, photo: null, note: null},
    {id: "teapot", title: "Teapot", store: null, price: null, photo: null, note: null, onMyList: true},
  ]}});
  await renderPage();
  const messages = locale === "en" ? en : es;
  const add = container.querySelector<HTMLAnchorElement>("[data-copy=add]")!;
  expect(add.textContent).toBe(messages.lists.copy.add);
  expect(add.getAttribute("href")).toBe("/lists/alex/items/scarf/copy?exchange=exchange");
  const saved = container.querySelector("[data-copy=on-list]")!;
  expect(saved.textContent).toBe(messages.lists.copy.onList + messages.lists.copy.seeIt);
  expect(saved.querySelector("a")?.getAttribute("href")).toBe("/lists/member");
});
