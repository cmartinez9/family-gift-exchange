import type {ReactNode} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {NextIntlClientProvider} from "next-intl";
import {beforeEach, expect, it, vi} from "vitest";
import en from "../../messages/en.json";
import type {Viewer} from "../../src/server/auth";
import type {Template} from "../../src/server/messages/templates";
import {renderServerTree} from "../helpers/render-server";
import {HomeScreen} from "../../src/app/[locale]/_home/home-screen";

const server = vi.hoisted(() => ({
  getClosedSeason: vi.fn(), getListExchangeCard: vi.fn(), listFamilyWishlists: vi.fn(), listNotifications: vi.fn(),
  myPerson: vi.fn(), unansweredQuestionCount: vi.fn(), waitingPinResets: vi.fn(), unsentKeys: vi.fn(),
  setupState: vi.fn(), closeSetup: vi.fn(),
  questionSummary: vi.fn(), waitingOnHelpedLists: vi.fn(),
}));
vi.mock("@/server/auth/home-screen", () => ({setupState: server.setupState, closeSetup: server.closeSetup}));
vi.mock("@/components/home-screen/actions", () => ({hideSetup: vi.fn(), rememberAdded: vi.fn(), rememberIconSignIn: vi.fn()}));
vi.mock("next/navigation", () => ({useRouter: () => ({refresh: vi.fn()})}));
vi.mock("@/server/auth/families", () => ({waitingPinResets: server.waitingPinResets, unsentKeys: server.unsentKeys}));
vi.mock("@/server/db/client", () => ({withFamily: async (_id: string, action: (tx: unknown) => unknown) => action({})}));
vi.mock("@/server/draw", () => ({myPerson: server.myPerson, unansweredQuestionCount: server.unansweredQuestionCount}));
vi.mock("@/server/lists", () => ({
  getListExchangeCard: server.getListExchangeCard,
  getClosedSeason: server.getClosedSeason,
  listFamilyWishlists: server.listFamilyWishlists,
}));
vi.mock("@/server/lists/claims", () => ({getGettingList: async () => []}));
vi.mock("@/server/messages/inbox", () => ({listNotifications: server.listNotifications}));
vi.mock("@/server/messages/delivery", () => ({schedulePushDelivery: vi.fn()}));
vi.mock("@/server/lists/questions", () => ({
  questionSummary: server.questionSummary, waitingOnHelpedLists: server.waitingOnHelpedLists,
}));
vi.mock("next-intl/server", async () => {
  const {createFormatter, createTranslator} = await import("next-intl");
  return {
    getFormatter: async () => createFormatter({locale: "en", timeZone: "UTC"}),
    getTranslations: async (namespace: keyof typeof en) => createTranslator({locale: "en", messages: en, namespace}),
  };
});
vi.mock("@/i18n/navigation", () => ({
  Link: ({href, children}: {href: string; children: ReactNode}) => <a href={href}>{children}</a>,
}));

const viewer: Viewer = {familyId: "family", personId: "member", actingAs: "member", sessionId: "session", isOrganizer: false};
function notice(template: Template, isRead = false) {
  return {template, isRead, language: "en", title: en.notify.templates[template].title};
}
async function home(currentViewer = viewer) {
  const tree = await renderServerTree(await HomeScreen({viewer: currentViewer}));
  return renderToStaticMarkup(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC">{tree}</NextIntlClientProvider>);
}

beforeEach(() => {
  server.getClosedSeason.mockResolvedValue({id: "exchange", name: "Winter"});
  server.getListExchangeCard.mockResolvedValue(null);
  server.listFamilyWishlists.mockResolvedValue([{id: "member", name: "Rowan", itemCount: 1, helperId: null}]);
  server.listNotifications.mockResolvedValue([]);
  server.myPerson.mockResolvedValue(null);
  server.unansweredQuestionCount.mockResolvedValue(0);
  server.waitingPinResets.mockResolvedValue([]);
  server.unsentKeys.mockResolvedValue([]);
  // Home's "Finish setting up" card is put away unless a test opens it
  server.setupState.mockResolvedValue({closed: true, sizes: false, said: false, iconSignIn: false});
  server.closeSetup.mockReset();
  server.questionSummary.mockResolvedValue({total: 0, newAnswers: 0, waitingForYou: 0, perPerson: new Map()});
  server.waitingOnHelpedLists.mockResolvedValue(new Map());
});

const open = {closed: false, sizes: false, said: false, iconSignIn: false};

it("puts Finish setting up in the list card's place, above notices, with the list's button first and no cross", async () => {
  server.getClosedSeason.mockResolvedValue(null);
  server.setupState.mockResolvedValue(open);
  server.listFamilyWishlists.mockResolvedValue([{id: "member", name: "Rowan", itemCount: 0, helperId: null}]);
  server.listNotifications.mockResolvedValue([notice("budget-changed")]);
  const markup = await home();
  expect(markup).toContain(en.homeScreen.setupTitle);
  expect(markup).not.toContain(en.homeScreen.listTitle);
  expect(markup).not.toContain('href="/notifications"');
  expect(markup).toContain(`>${en.homeScreen.listButton}<`);
  expect(markup).toContain('href="/lists/member/profile"');
  expect(markup).toContain(en.homeScreen.setupHomeLead);
  expect(markup).not.toContain(en.homeScreen.setupHide);
});

it("ticks the list and sizes, moves the button to the home screen, and offers the cross once the list has something", async () => {
  server.getClosedSeason.mockResolvedValue(null);
  server.setupState.mockResolvedValue({...open, sizes: true});
  const markup = await home();
  expect(markup.match(/data-done=""/g)).toHaveLength(2);
  expect(markup).toContain(`>${en.homeScreen.setupHomeButton}<`);
  expect(markup).toContain(`aria-label="${en.homeScreen.setupHide}"`);
});

it.each([{said: true}, {iconSignIn: true}])("counts the home screen done with %o", async (done) => {
  server.getClosedSeason.mockResolvedValue(null);
  server.setupState.mockResolvedValue({...open, ...done});
  const markup = await home();
  expect(markup).toContain('data-row="home" data-done=""');
  expect(markup).toContain(`>${en.homeScreen.setupSizesButton}<`);
  expect(markup).not.toContain(en.homeScreen.setupHomeLead);
});

it("puts the card away for good once list, sizes and home screen are all done, and the usual order returns", async () => {
  server.getClosedSeason.mockResolvedValue(null);
  server.setupState.mockResolvedValue({...open, sizes: true, said: true});
  server.listNotifications.mockResolvedValue([notice("budget-changed")]);
  const markup = await home();
  expect(markup).not.toContain(en.homeScreen.setupTitle);
  expect(markup).toContain('href="/notifications"');
  expect(server.closeSetup).toHaveBeenCalledWith(expect.anything(), viewer, expect.any(Date));
});

it("keeps an organizer's PIN reset and unsent keys above Finish setting up", async () => {
  server.getClosedSeason.mockResolvedValue(null);
  server.setupState.mockResolvedValue(open);
  server.unsentKeys.mockResolvedValue([{id: "relative", name: "Robin"}]);
  const keys = await home({...viewer, isOrganizer: true});
  expect(keys).toContain("Robin’s key isn’t sent yet");
  expect(keys).not.toContain(en.homeScreen.setupTitle);
  server.unsentKeys.mockResolvedValue([]);
  server.waitingPinResets.mockResolvedValue([{personId: "relative", name: "Robin"}]);
  const reset = await home({...viewer, isOrganizer: true});
  expect(reset).toContain('href="/family/keys#member-relative"');
  expect(reset).not.toContain(en.homeScreen.setupTitle);
  server.waitingPinResets.mockResolvedValue([]);
  expect(await home({...viewer, isOrganizer: true})).toContain(en.homeScreen.setupTitle);
});

it.each(["claimed-item-changed", "pin-reset-request", "key-opened-elsewhere"] as const)(
  "keeps %s actionable on Home after a season closes", async (template) => {
    server.listNotifications.mockResolvedValue([notice("exchange-closed"), notice("budget-changed"), notice(template)]);
    const markup = await home();
    expect(markup).toContain(en.notify.templates[template].title);
    expect(markup).toContain('href="/notifications"');
    expect(markup).not.toContain(en.notify.templates["budget-changed"].title);
    expect(markup).toContain('href="/exchanges/exchange"');
  },
);

it.each(["exchange-closed", "budget-changed", "names-drawn", "question-asked", "list-nudge"] as const)(
  "suppresses obsolete %s notices on closed Home", async (template) => {
    server.listNotifications.mockResolvedValue([notice(template)]);
    expect(await home()).not.toContain('href="/notifications"');
  },
);

it("keeps read claim-change notices off Home", async () => {
  server.listNotifications.mockResolvedValue([notice("claimed-item-changed", true)]);
  expect(await home()).not.toContain(en.notify.templates["claimed-item-changed"].title);
});

it.each(["budget-changed", "question-asked"] as const)("keeps %s actionable while there is no closed season", async (template) => {
  server.getClosedSeason.mockResolvedValue(null);
  server.listNotifications.mockResolvedValue([notice(template)]);
  expect(await home()).toContain(en.notify.templates[template].title);
});

it("keeps a waiting PIN reset beside the wrap and ahead of the organizer's empty list and notices", async () => {
  server.listFamilyWishlists.mockResolvedValue([{id: "member", name: "Rowan", itemCount: 0, helperId: null}]);
  server.waitingPinResets.mockResolvedValue([{personId: "relative", name: "Robin"}]);
  server.listNotifications.mockResolvedValue([notice("exchange-closed"), notice("claimed-item-changed")]);
  const markup = await home({...viewer, isOrganizer: true});
  expect(markup).toContain('href="/exchanges/exchange"');
  expect(markup).toContain('href="/family/keys#member-relative"');
  expect(markup).not.toContain(en.homeScreen.listTitle);
  expect(markup).not.toContain('href="/notifications"');
});

it.each([0, 1])("prioritizes PIN resets then questions ahead of lists and notices with %i waiting resets", async (resets) => {
  server.getClosedSeason.mockResolvedValue(null);
  server.getListExchangeCard.mockResolvedValue({id: "open-exchange", name: "Winter"});
  server.myPerson.mockResolvedValue({recipientId: "relative"});
  server.unansweredQuestionCount.mockResolvedValue(1);
  server.waitingPinResets.mockResolvedValue(resets ? [{personId: "relative", name: "Robin"}] : []);
  server.listFamilyWishlists.mockResolvedValue([{id: "member", name: "Rowan", itemCount: 0, helperId: null}]);
  server.listNotifications.mockResolvedValue([notice("budget-changed")]);
  const markup = await home({...viewer, isOrganizer: true});
  if (resets) {
    expect(markup).toContain('href="/family/keys#member-relative"');
    expect(markup).not.toContain(en.homeScreen.questionTitle);
  } else {
    expect(markup).toContain(en.homeScreen.questionTitle);
    expect(markup).toContain('href="/exchanges/open-exchange?answer=1"');
  }
  expect(markup).not.toContain(en.homeScreen.listTitle);
  expect(markup).not.toContain('href="/notifications"');
});

it("leads the organizer back to Send keys while drawn keys are still unsent, after a PIN reset and ahead of their empty list", async () => {
  server.getClosedSeason.mockResolvedValue(null);
  server.listFamilyWishlists.mockResolvedValue([{id: "member", name: "Rowan", itemCount: 0, helperId: null}]);
  server.unsentKeys.mockResolvedValue([{id: "relative", name: "Robin"}, {id: "cousin", name: "Sky"}]);
  const markup = await home({...viewer, isOrganizer: true});
  expect(markup).toContain("2 keys aren’t sent yet");
  expect(markup).toContain('href="/family/keys"');
  expect(markup).not.toContain(en.homeScreen.listTitle);

  server.unsentKeys.mockResolvedValue([{id: "relative", name: "Robin"}]);
  expect(await home({...viewer, isOrganizer: true})).toContain("Robin’s key isn’t sent yet");

  server.waitingPinResets.mockResolvedValue([{personId: "relative", name: "Robin"}]);
  const reset = await home({...viewer, isOrganizer: true});
  expect(reset).toContain('href="/family/keys#member-relative"');
  expect(reset).not.toContain(en.homeScreen.keysLead);
});

it("opens the family's questions from the gold card when someone asked about your list, with or without an exchange", async () => {
  server.getClosedSeason.mockResolvedValue(null);
  server.questionSummary.mockResolvedValue({total: 3, newAnswers: 0, waitingForYou: 2, perPerson: new Map()});
  server.listNotifications.mockResolvedValue([notice("budget-changed")]);
  const markup = await home();
  expect(markup).toContain(en.homeScreen.questionTitle);
  expect(markup).toContain("You have 2 questions about your list. Nobody sees who asked.");
  expect(markup).toContain('href="/lists/questions"');
  expect(markup).not.toContain("?answer=1");
  expect(markup).not.toContain('href="/notifications"');
});

it("says how many questions wait on the list of someone you help", async () => {
  server.getClosedSeason.mockResolvedValue(null);
  server.listFamilyWishlists.mockResolvedValue([
    {id: "member", name: "Rowan", itemCount: 1, helperId: null}, {id: "child", name: "Beto", itemCount: 2, helperId: "member"},
  ]);
  server.waitingOnHelpedLists.mockResolvedValue(new Map([["child", 1]]));
  expect(await home()).toContain("2 things · 1 question to answer");
});
