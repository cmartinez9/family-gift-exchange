// @vitest-environment jsdom
import {act, type ComponentProps, type ReactNode} from "react";
import {createRoot, type Root} from "react-dom/client";
import {NextIntlClientProvider} from "next-intl";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import en from "../../messages/en.json";
import {SetupCard} from "../../src/app/[locale]/_home/setup-card";
import {hideSetup, rememberAdded} from "../../src/components/home-screen/actions";
import {dismissToast, ToastHost} from "../../src/components/ui/toast";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({useRouter: () => ({refresh})}));
vi.mock("next/image", () => ({default: (props: {alt: string}) => <span role="img" aria-label={props.alt} />}));
vi.mock("@/components/home-screen/actions", () => ({hideSetup: vi.fn(async () => {}), rememberAdded: vi.fn(async () => {})}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({href, children, ...rest}: {href: string; children: ReactNode}) => <a href={href} {...rest}>{children}</a>,
}));

const {homeScreen, homeScreenGuide: guide} = en;
let container: HTMLDivElement;
let root: Root;
let standalone = false;

const props: ComponentProps<typeof SetupCard> = {
  list: true, sizes: false, said: false, iconSignIn: false, listHref: "/lists/me", sizesHref: "/lists/me/profile", familyId: "family",
};

async function render(overrides: Partial<ComponentProps<typeof SetupCard>> = {}) {
  await act(async () => root.render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="America/Chicago">
      <SetupCard {...props} {...overrides} />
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
  vi.mocked(hideSetup).mockClear();
  vi.mocked(rememberAdded).mockClear();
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
  expect(hideSetup).toHaveBeenLastCalledWith(true);
  expect(document.querySelector(".fge-toast")?.textContent).toContain(homeScreen.setupHidden);
  await click(document.querySelector<HTMLButtonElement>(".fge-toast button")!);
  expect(card()).not.toBeNull();
  expect(hideSetup).toHaveBeenLastCalledWith(false);
  expect(refresh).toHaveBeenCalled();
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
