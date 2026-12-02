// @vitest-environment jsdom
import {act, type ComponentProps, type ReactNode} from "react";
import {createRoot, type Root} from "react-dom/client";
import {NextIntlClientProvider} from "next-intl";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import en from "../../messages/en.json";
import {SetupCard} from "../../src/app/[locale]/_home/setup-card";
import {HomeScreenStep} from "../../src/app/[locale]/welcome/home-screen/home-screen-step";
import {hideSetup, rememberAdded} from "../../src/components/home-screen/actions";
import {dismissToast, ToastHost} from "../../src/components/ui/toast";

const refresh = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({push: vi.fn(), replace: vi.fn()}));
vi.mock("next/navigation", () => ({useRouter: () => ({refresh}), unstable_rethrow: vi.fn()}));
vi.mock("next/image", () => ({default: (props: {alt: string}) => <span role="img" aria-label={props.alt} />}));
vi.mock("@/components/home-screen/actions", () => ({hideSetup: vi.fn(async () => {}), rememberAdded: vi.fn(async () => true)}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({href, children, ...rest}: {href: string; children: ReactNode}) => <a href={href} {...rest}>{children}</a>,
  useRouter: () => router,
}));
vi.mock("@/components/ui/screen", () => ({
  Screen: ({children, actions}: {children: ReactNode; actions: ReactNode}) => <main>{children}{actions}</main>,
}));
vi.mock("../../src/app/[locale]/sign-in/get-in", () => ({WelcomeSteps: () => null}));

const {homeScreen, homeScreenGuide: guide} = en;
let container: HTMLDivElement;
let root: Root;
let standalone = false;

const props: ComponentProps<typeof SetupCard> = {
  list: true, sizes: false, said: false, iconSignIn: false, listHref: "/lists/me", sizesHref: "/lists/me/profile", familyId: "family", actingAs: "tomas",
};

async function render(overrides: Partial<ComponentProps<typeof SetupCard>> = {}) {
  await act(async () => root.render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="America/Chicago">
      <SetupCard key={overrides.actingAs ?? props.actingAs} {...props} {...overrides} />
      <ToastHost undoLabel="Undo" />
    </NextIntlClientProvider>,
  ));
}

const card = () => container.querySelector("[data-setup]");
const done = (row: string) => container.querySelector(`[data-row="${row}"][data-done]`) !== null;
function button(name: string | RegExp) {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find((element) => (typeof name === "string" ? (element.getAttribute("aria-label") ?? element.textContent) === name : name.test(element.textContent ?? "")));
  if (!found) throw new Error(`no button ${name}`);
  return found;
}
async function click(element: HTMLElement) {
  await act(async () => element.click());
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  standalone = false;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: /standalone/.test(query) ? standalone : false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  // sheets finish their motion at once
  Element.prototype.animate = vi.fn().mockImplementation(() => ({cancel() {}, set onfinish(done: () => void) { done(); }}));
  Element.prototype.getAnimations = () => [];
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  refresh.mockReset();
  router.push.mockReset();
  router.replace.mockReset();
  vi.mocked(hideSetup).mockClear();
  vi.mocked(rememberAdded).mockReset().mockResolvedValue(true);
});

it.each(["rejected", "refused"])("keeps setup unfinished after an I added it save is %s and allows retry", async (failure) => {
  if (failure === "rejected") vi.mocked(rememberAdded).mockRejectedValueOnce(new Error("offline"));
  else vi.mocked(rememberAdded).mockResolvedValueOnce(false);
  await render({sizes: true});
  await click(button(homeScreen.setupHomeButton));
  await click(button(guide.added));

  expect(card()).not.toBeNull();
  expect(done("home")).toBe(false);
  expect(document.querySelector("dialog[open]")?.textContent).not.toContain(guide.openTitle);
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("That didn't save. Try again.");
  expect(button(guide.added).disabled).toBe(false);

  await click(button(guide.added));
  expect(rememberAdded).toHaveBeenCalledTimes(2);
  expect(rememberAdded).toHaveBeenLastCalledWith("tomas");
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(document.querySelector("dialog[open]")?.textContent).toContain(guide.openTitle);
  expect(card()).toBeNull();
  await click(button(guide.gotIt));
  expect(refresh).toHaveBeenCalledOnce();
});

it("waits for I added it to save before completing setup", async () => {
  const saved = Promise.withResolvers<boolean>();
  vi.mocked(rememberAdded).mockReturnValueOnce(saved.promise);
  await render({sizes: true});
  await click(button(homeScreen.setupHomeButton));
  const added = button(guide.added);
  await click(added);
  await click(added);
  expect(rememberAdded).toHaveBeenCalledOnce();
  expect(added.disabled).toBe(true);
  expect(card()).not.toBeNull();
  expect(done("home")).toBe(false);
  expect(document.querySelector("dialog[open]")?.textContent).not.toContain(guide.openTitle);

  await act(async () => saved.resolve(true));
  expect(card()).toBeNull();
  expect(document.querySelector("dialog[open]")?.textContent).toContain(guide.openTitle);
});

it.each(["rejected", "refused"])("keeps onboarding on the guide after a save is %s and waits for the retry before navigating", async (failure) => {
  if (failure === "rejected") vi.mocked(rememberAdded).mockRejectedValueOnce(new Error("offline"));
  else vi.mocked(rememberAdded).mockResolvedValueOnce(false);
  await act(async () => root.render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="America/Chicago">
      <HomeScreenStep familyId="family" actingAs="tomas" />
    </NextIntlClientProvider>,
  ));
  const added = [...container.querySelectorAll<HTMLElement>("button, a")]
    .find((element) => element.textContent === en.getIn.homeStep.added)!;
  await click(added);
  expect(rememberAdded).toHaveBeenCalledOnce();
  expect(rememberAdded).toHaveBeenLastCalledWith("tomas");
  expect(router.push).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("That didn't save. Try again.");

  const saved = Promise.withResolvers<boolean>();
  vi.mocked(rememberAdded).mockReturnValueOnce(saved.promise);
  await click(added);
  await click(added);
  expect(rememberAdded).toHaveBeenCalledTimes(2);
  expect(button(en.getIn.homeStep.added).disabled).toBe(true);
  expect(router.push).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')).toBeNull();

  await act(async () => saved.resolve(true));
  expect(router.push).toHaveBeenCalledExactlyOnceWith("/welcome/done?home=added");
});

afterEach(async () => {
  await act(async () => { dismissToast(); root.unmount(); });
  container.remove();
  vi.unstubAllGlobals();
});

it("keeps the cross away while the list is empty, so it never hides the ask for a first idea", async () => {
  await render({list: false});
  expect(card()).not.toBeNull();
  expect(container.querySelector(`[aria-label="${homeScreen.setupHide}"]`)).toBeNull();
  expect(container.querySelector('a[href="/lists/me"]')?.textContent).toContain(homeScreen.listButton);
});

it("puts the card away with Undo, and remembers both on the server", async () => {
  await render();
  await click(button(homeScreen.setupHide));
  expect(card()).toBeNull();
  expect(hideSetup).toHaveBeenLastCalledWith("tomas", true);
  expect(document.querySelector(".fge-toast")?.textContent).toContain(homeScreen.setupHidden);
  await click(document.querySelector<HTMLButtonElement>(".fge-toast button")!);
  expect(card()).not.toBeNull();
  expect(hideSetup).toHaveBeenLastCalledWith("tomas", false);
  expect(refresh).toHaveBeenCalled();
});

it("keeps a surviving Undo bound to the profile whose setup was hidden", async () => {
  await render();
  await click(button(homeScreen.setupHide));
  await render({actingAs: "marisol"});
  expect(card()).not.toBeNull();

  await click(document.querySelector<HTMLButtonElement>(".fge-toast button")!);
  expect(hideSetup).toHaveBeenLastCalledWith("tomas", false);
  expect(card()).not.toBeNull();
});

it("ticks the home-screen row when the app runs from its icon", async () => {
  standalone = true;
  await render();
  expect(done("home")).toBe(true);
  expect(done("sizes")).toBe(false);
  expect(container.textContent).not.toContain(homeScreen.setupHomeLead);
});

it("ends the guide with I added it or Not now; I added it ticks the row and says to open the gift", async () => {
  await render({sizes: true});
  await click(button(homeScreen.setupHomeButton));
  const sheet = () => document.querySelector("dialog[open]");
  expect(sheet()?.textContent).toContain(guide.iphoneTitle);
  expect(sheet()?.textContent).not.toContain(guide.gotIt);
  await click(button(guide.notNow));
  expect(sheet()).toBeNull();
  expect(rememberAdded).not.toHaveBeenCalled();

  await click(button(homeScreen.setupHomeButton));
  await click(button(new RegExp(`^${guide.added}$`)));
  expect(rememberAdded).toHaveBeenCalledOnce();
  expect(sheet()?.textContent).toContain(guide.openTitle);
  expect(sheet()?.textContent).toContain(guide.openLead);
  // list, sizes and now the home screen are done: the card has nothing left, while the sheet stays up
  expect(card()).toBeNull();
  expect(refresh).not.toHaveBeenCalled();
  await click(button(guide.gotIt));
  expect(sheet()).toBeNull();
  expect(refresh).toHaveBeenCalledOnce();
});
