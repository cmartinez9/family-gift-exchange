// @vitest-environment jsdom
import {act, type ComponentProps, type ReactNode} from "react";
import {createRoot} from "react-dom/client";
import {renderToStaticMarkup} from "react-dom/server";
import {NextIntlClientProvider} from "next-intl";
import {beforeEach, expect, it, vi} from "vitest";
import en from "../../messages/en.json";
import {DrawError} from "../../src/server/draw/access";
import {InvalidSeal} from "../../src/server/draw/store";
import {renderServerTree} from "../helpers/render-server";
import {WelcomeSteps, type WelcomeStep} from "../../src/app/[locale]/sign-in/get-in";
import {resetTrail} from "../../src/components/ui/back-trail";
import {pendingMove, settleMove} from "../../src/components/ui/motion/page-motion";

const server = vi.hoisted(() => ({memberDrawStatus: vi.fn(), myPerson: vi.fn(), getListExchangeCard: vi.fn(),
  listFamilyWishlists: vi.fn(), requireWelcomeViewer: vi.fn(), loadWishlist: vi.fn()}));
const viewer = {familyId: "family", personId: "member", actingAs: "member", sessionId: "session", isOrganizer: false};
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`redirect:${url}`); }, usePathname: () => "/en/welcome",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next-intl/server", async () => {
  const {createTranslator} = await import("next-intl");
  return {getLocale: async () => "en", getTranslations: async (namespace: keyof typeof en) =>
    createTranslator({locale: "en", messages: en, namespace})};
});
vi.mock("@/server/auth", () => ({requireViewer: async () => viewer}));
vi.mock("../../src/app/[locale]/welcome/viewer", () => ({requireWelcomeViewer: server.requireWelcomeViewer}));
vi.mock("../../src/app/[locale]/lists/data", () => ({loadWishlist: server.loadWishlist}));
vi.mock("@/server/db/client", () => ({withFamily: async (_id: string, action: (tx: object) => unknown) => action({})}));
vi.mock("@/server/auth/account", () => ({organizerName: async () => "Paloma", mySizes: async () => ({noClothes: false, sizes: {}}),
  listCount: async () => 0, faceIdOnDevice: async () => false}));
vi.mock("@/server/lists", () => ({getListExchangeCard: server.getListExchangeCard, listFamilyWishlists: server.listFamilyWishlists}));
vi.mock("@/server/draw", async () => {
  const {DrawError} = await import("../../src/server/draw/access");
  const {InvalidSeal} = await import("../../src/server/draw/store");
  return {DrawError, InvalidSeal, memberDrawStatus: server.memberDrawStatus, myPerson: server.myPerson};
});
vi.mock("../../src/app/[locale]/exchanges/person", () => ({MemberPerson: () => <div data-welcome-reveal="" />}));
vi.mock("../../src/app/[locale]/sign-in/actions", () => ({}));
vi.mock("../../src/app/[locale]/lists/actions", () => ({saveProfileField: vi.fn()}));
vi.mock("../../src/app/[locale]/welcome/actions", () => ({addFirstThing: vi.fn()}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({onClick, ...props}: ComponentProps<"a">) => <a {...props} onClick={(event) => {
    onClick?.(event);
    event.preventDefault();
  }} />,
  useRouter: () => ({push: vi.fn()}),
}));

const {default: WelcomePage} = await import("../../src/app/[locale]/welcome/page");
const {default: WelcomeDonePage} = await import("../../src/app/[locale]/welcome/done/page");
const {default: WelcomeSizesPage} = await import("../../src/app/[locale]/welcome/sizes/page");
const {default: WelcomeMoreSizesPage} = await import("../../src/app/[locale]/welcome/sizes/more/page");
const {default: ProfilePage} = await import("../../src/app/[locale]/lists/[personId]/profile/page");

async function render(page: ReactNode) {
  const tree = await renderServerTree(page);
  return renderToStaticMarkup(<NextIntlClientProvider locale="en" messages={en} timeZone="America/Chicago">{tree}</NextIntlClientProvider>);
}

async function expectSizesBack(available: boolean) {
  const page = new DOMParser().parseFromString(await render(await WelcomeSizesPage()), "text/html");
  expect(page.querySelector("h1")?.textContent).toBe(en.getIn.sizes.title);
  expect(page.querySelector('a[href="/welcome/list"]')?.textContent).toBe(en.getIn.sizes.skip);
  const back = page.querySelector('a[href="/welcome"]');
  if (available) {
    expect(back?.textContent).toBe(`${en.ui.back} ${en.getIn.steps.person}`);
    expect(page.querySelector("[data-edge-swipe]")).not.toBeNull();
  } else {
    expect(back).toBeNull();
    expect(page.querySelector("[data-back-row]")).toBeNull();
    expect(page.querySelector("[data-edge-swipe]")).toBeNull();
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  server.requireWelcomeViewer.mockResolvedValue(viewer);
  server.loadWishlist.mockResolvedValue({owner: {id: viewer.actingAs, name: "Marisol", noClothes: false}, sizes: [],
    about: {likes: null, dislikes: null, allergies: null, colors: null}});
  server.getListExchangeCard.mockResolvedValue({id: "exchange", budgetAmount: "50"});
  server.memberDrawStatus.mockResolvedValue({status: "waiting"});
  server.myPerson.mockResolvedValue(null);
  server.listFamilyWishlists.mockResolvedValue([]);
});

it.each([
  {step: 3, previous: "person", from: "/welcome/sizes", href: "/welcome"},
  {step: 4, previous: "sizes", from: "/welcome/list", href: "/welcome/sizes"},
  {step: 5, previous: "list", from: "/welcome/home-screen", href: "/welcome/list"},
] satisfies {step: number; previous: WelcomeStep; from: string; href: string}[])("uses the reverse step move from welcome step $step", async ({step, previous, from, href}) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  resetTrail();
  window.history.replaceState(null, "", `/en${from}`);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(
      <NextIntlClientProvider locale="en" messages={en} timeZone="America/Chicago">
        <WelcomeSteps step={step} back={{href, step: previous}} />
      </NextIntlClientProvider>,
    ));
    const back = container.querySelector<HTMLAnchorElement>("[data-back-row] a")!;
    expect(back.getAttribute("href")).toBe(href);
    await act(async () => back.click());
    expect(pendingMove()).toBe("step-back");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    settleMove();
    vi.unstubAllGlobals();
  }
});

it.each([false, true])("keeps both expanded-size links and their return within onboarding (borrowed: %s)", async (borrowed) => {
  const current = borrowed ? {...viewer, borrowed: {lenderSessionId: "owner", lenderPersonId: "owner", hidden: true}} : viewer;
  server.requireWelcomeViewer.mockResolvedValue(current);
  const suffix = borrowed ? `?borrowed=${viewer.sessionId}` : "";
  const props = borrowed ? {searchParams: Promise.resolve({borrowed: viewer.sessionId})} : {};
  const sizes = new DOMParser().parseFromString(await render(await WelcomeSizesPage(props)), "text/html");
  const links = [...sizes.querySelectorAll("a")];
  for (const label of [en.getIn.sizes.more, en.getIn.sizes.waistLength]) {
    expect(links.find((link) => link.textContent === label)?.getAttribute("href")).toBe(`/welcome/sizes/more${suffix}`);
  }
  const more = new DOMParser().parseFromString(await render(await WelcomeMoreSizesPage(props)), "text/html");
  expect(more.querySelector(`a[href="/welcome/sizes${suffix}"]`)?.textContent)
    .toBe(`${en.ui.back} ${en.getIn.sizes.title}`);
  expect(server.loadWishlist).toHaveBeenCalledWith(current, viewer.actingAs, true);
});

it("returns the regular profile editor to My list outside onboarding", async () => {
  const page = new DOMParser().parseFromString(await render(await ProfilePage({params: Promise.resolve({personId: viewer.actingAs})})), "text/html");
  expect(page.querySelector(`a[href="/lists/${viewer.actingAs}"]`)?.textContent).toBe(`${en.ui.back} ${en.lists.myList}`);
  expect(page.querySelector('a[href="/welcome/sizes"]')).toBeNull();
});

it("promises a person later only to a participant waiting for names to be drawn", async () => {
  const markup = await render(await WelcomePage());
  expect(markup).toContain(en.getIn.later.title);
  expect(new DOMParser().parseFromString(markup, "text/html").querySelector("[data-page-title] p")?.textContent)
    .toBe(en.getIn.later.leadOrganizer.replace("{organizer}", "Paloma"));
  expect(markup).toContain('href="/welcome/sizes"');
  expect(await render(await WelcomeDonePage())).toContain(en.getIn.later.title);
  await expectSizesBack(true);
  expect(server.memberDrawStatus).toHaveBeenCalledWith(viewer, "exchange");
  expect(server.myPerson).not.toHaveBeenCalled();
});

it.each([
  ["a member not taking part", () => server.memberDrawStatus.mockResolvedValue({status: "notParticipating"})],
  ["a closed exchange", () => server.memberDrawStatus.mockResolvedValue({status: "closed"})],
  ["no current exchange", () => server.getListExchangeCard.mockResolvedValue(null)],
  ["an unavailable assignment", () => server.memberDrawStatus.mockResolvedValue({status: "ready"})],
  ["draw recovery", () => server.memberDrawStatus.mockRejectedValue(new DrawError("repairImpossible"))],
  ["a draw recovery timeout", () => server.memberDrawStatus.mockRejectedValue(new DrawError("checkTimedOut"))],
  ["an unavailable draw", () => server.memberDrawStatus.mockRejectedValue(new DrawError("notFound"))],
  ["a damaged draw seal", () => server.memberDrawStatus.mockRejectedValue(new InvalidSeal())],
] as const)("skips the person step and makes no promise for %s", async (_name, arrange) => {
  arrange();
  await expect(WelcomePage()).rejects.toThrow("redirect:/en/welcome/sizes");
  const markup = await render(await WelcomeDonePage());
  expect(markup).not.toContain(en.getIn.later.title);
  expect(markup).toContain(en.getIn.done.sizesLater);
  expect(markup).toContain(en.getIn.done.listLater);
  await expectSizesBack(false);
});

it("keeps an unopened assignment in the reveal flow", async () => {
  server.memberDrawStatus.mockResolvedValue({status: "ready"});
  server.myPerson.mockResolvedValue({recipientId: null, version: 1});
  const markup = await render(await WelcomePage());
  expect(markup).toContain("data-welcome-reveal");
  expect(markup).not.toContain(en.getIn.later.title);
  expect(await render(await WelcomeDonePage())).not.toContain(en.getIn.later.title);
  await expectSizesBack(true);
  expect(server.myPerson).toHaveBeenCalledWith(viewer, "exchange");
});

it("keeps an opened person on the person step and All set", async () => {
  server.memberDrawStatus.mockResolvedValue({status: "ready"});
  server.myPerson.mockResolvedValue({recipientId: "recipient", version: 1});
  server.listFamilyWishlists.mockResolvedValue([{id: "recipient", name: "Tomas"}]);
  const markup = await render(await WelcomePage());
  expect(markup).toContain("data-person-opened");
  expect(markup).toContain('href="/welcome/sizes"');
  expect(markup).not.toContain("data-welcome-reveal");
  const done = await render(await WelcomeDonePage());
  expect(done).toContain(en.lists.givingTo.replace("{name}", "Tomas"));
  expect(done).not.toContain(en.getIn.later.title);
  await expectSizesBack(true);
});

it.each([new DrawError("forbidden"), new Error("offline")])("propagates %s instead of treating it as a waiting draw", async (error) => {
  server.memberDrawStatus.mockRejectedValue(error);
  await expect(WelcomePage()).rejects.toBe(error);
  await expect(WelcomeDonePage()).rejects.toBe(error);
});
