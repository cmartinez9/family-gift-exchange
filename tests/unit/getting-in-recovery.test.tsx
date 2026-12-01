// @vitest-environment jsdom
import {act, Component, StrictMode, type ReactNode} from "react";
import {createRoot, type Root} from "react-dom/client";
import {NextIntlClientProvider} from "next-intl";
import {redirect} from "next/navigation";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import en from "../../messages/en.json";
import es from "../../messages/es.json";
import {CodeEntry, KeyAlreadyOpened, KeyWelcome, SignInWithPin} from "../../src/app/[locale]/sign-in/get-in";
import {EnterPin, MakePin} from "../../src/app/[locale]/sign-in/pin-screens";
import {AddStep, SizesStep} from "../../src/app/[locale]/welcome/steps";
import {tryAuthAction} from "../../src/app/[locale]/sign-in/client-action";
import type {AuthResult} from "../../src/app/[locale]/sign-in/actions";
import {beginMove, pendingMove, settleMove} from "../../src/components/ui/motion/page-motion";
import type {PreviewState} from "../../src/app/[locale]/lists/action-types";
import {dismissToast, ToastHost} from "../../src/components/ui/toast";

const actions = vi.hoisted(() => ({
  previewCode: vi.fn(), useKey: vi.fn(), beginFaceId: vi.fn(), finishFaceIdEnrollment: vi.fn(),
  finishFaceIdSignIn: vi.fn(), forgotPin: vi.fn(), reportUsedKey: vi.fn(), enterPin: vi.fn(), openFamily: vi.fn(),
  noticeUsedKeyLink: vi.fn(),
}));
const lists = vi.hoisted(() => ({previewItemLink: vi.fn(), saveProfileField: vi.fn(), saveItem: vi.fn()}));
const previews = vi.hoisted(() => vi.fn());
const welcome = vi.hoisted(() => ({addFirstThing: vi.fn()}));
const router = vi.hoisted(() => ({push: vi.fn(), replace: vi.fn()}));
const passkeyBrowser = vi.hoisted(() => ({startAuthentication: vi.fn(), startRegistration: vi.fn()}));
vi.mock("@simplewebauthn/browser", () => passkeyBrowser);
vi.mock("../../src/app/[locale]/sign-in/actions", () => actions);
vi.mock("../../src/app/[locale]/lists/actions", () => lists);
vi.mock("../../src/app/[locale]/welcome/actions", () => welcome);
vi.mock("@/i18n/navigation", () => ({
  Link: ({href, children}: {href: string; children: ReactNode}) => <a href={href}>{children}</a>,
  useRouter: () => router,
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  actions.noticeUsedKeyLink.mockReset().mockResolvedValue(false);
  previews.mockReset();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => ({json: () => previews()})));
  vi.stubGlobal("matchMedia", () => ({matches: false, addEventListener() {}, removeEventListener() {}}));
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:photo");
    static revokeObjectURL = vi.fn();
  });
  lists.saveProfileField.mockResolvedValue({status: "saved"});
  welcome.addFirstThing.mockResolvedValue({error: "could-not-save"});
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { dismissToast(); root.unmount(); });
  container.remove();
  settleMove();
  if (vi.isFakeTimers()) vi.clearAllTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function render(node: ReactNode, locale: "en" | "es" = "en") {
  await act(async () => root.render(
    <NextIntlClientProvider locale={locale} messages={locale === "es" ? es : en} timeZone="America/Chicago">{node}</NextIntlClientProvider>,
  ));
}

it("shows the Spanish used-key promise only after the server confirms the notice", async () => {
  const result = Promise.withResolvers<boolean>();
  actions.noticeUsedKeyLink.mockReturnValue(result.promise);
  await render(<KeyAlreadyOpened familyId="family" value="token" typed={false}
    entry={{personId: "rosa", name: "Rosa", familyName: "Family", usedAt: "2030-12-24", available: false}} organizer="Ana" />, "es");
  const told = es.getIn.used.told.replace("{name}", "Rosa");
  expect(actions.noticeUsedKeyLink).toHaveBeenCalledExactlyOnceWith("family~token", expect.any(String));
  expect(container.textContent).not.toContain(told);
  await act(async () => result.resolve(true));
  expect(container.textContent).toContain(told);
});

it("keeps PIN entry available if the used-key notice fails", async () => {
  actions.noticeUsedKeyLink.mockRejectedValue(new Error("offline"));
  await render(<KeyAlreadyOpened familyId="family" value="token" typed={false}
    entry={{personId: "rosa", name: "Rosa", familyName: "Family", usedAt: "2030-12-24", available: false}} organizer="Ana" />);
  expect(container.textContent).not.toContain("Rosa's phone will be told.");
  expect(button("4").disabled).toBe(false);
});

it("reuses an opening identity when React repeats the notice effect", async () => {
  actions.noticeUsedKeyLink.mockResolvedValue(true);
  await render(<StrictMode><KeyAlreadyOpened familyId="family" value="token" typed={false}
    entry={{personId: "rosa", name: "Rosa", familyName: "Family", usedAt: "2030-12-24", available: false}} organizer="Ana" /></StrictMode>);
  const calls = actions.noticeUsedKeyLink.mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  expect(new Set(calls.map(([, openingId]) => openingId)).size).toBe(1);
  expect(container.textContent).toContain(en.getIn.used.told.replace("{name}", "Rosa"));
});

it("keeps the opening identity and notice lifecycle through a wrong PIN and recovery", async () => {
  vi.useFakeTimers();
  actions.noticeUsedKeyLink.mockRejectedValue(new Error("offline"));
  actions.enterPin.mockResolvedValue({error: "invalidPin", triesLeft: 4});
  await render(<KeyAlreadyOpened familyId="family" value="token" typed={false}
    entry={{personId: "rosa", name: "Rosa", familyName: "Family", usedAt: "2030-12-24", available: false}} organizer="Ana" />);
  const openingId = actions.noticeUsedKeyLink.mock.calls[0][1];
  await type("1357");
  await advance(260);
  await type("4");
  expect(actions.noticeUsedKeyLink).toHaveBeenCalledOnce();
  expect(actions.enterPin.mock.calls[0][4]).toEqual({value: "token", typed: false, openingId});
  expect(button("2").disabled).toBe(false);
});

it("carries a failed opening POST's identity through the lock screen to Face ID recovery", async () => {
  vi.useFakeTimers();
  actions.noticeUsedKeyLink.mockRejectedValue(new Error("offline"));
  actions.enterPin.mockResolvedValue({error: "pinLocked", minutes: 2});
  actions.beginFaceId.mockResolvedValue({challenge: "challenge"});
  const response = {id: "credential", response: {userHandle: "owner"}};
  passkeyBrowser.startAuthentication.mockResolvedValue(response);
  actions.finishFaceIdSignIn.mockResolvedValue(true);
  await render(<KeyAlreadyOpened familyId="family" value="token" typed={false}
    entry={{personId: "rosa", name: "Rosa", familyName: "Family", usedAt: "2030-12-24", available: false, faceId: true}} organizer="Ana" />);
  const openingId = actions.noticeUsedKeyLink.mock.calls[0][1];
  await type("4268");
  await advance(260);
  await click(en.getIn.locked.face);
  expect(actions.finishFaceIdSignIn).toHaveBeenCalledExactlyOnceWith(response, {value: "token", typed: false, openingId});
  expect(actions.noticeUsedKeyLink).toHaveBeenCalledOnce();
  // Face ID sign-in opens on Home; You offers a new PIN for the few minutes after
  expect(router.replace).toHaveBeenCalledExactlyOnceWith("/");
});

it.each([
  ["a used key", false],
  ["a used key", true],
  ["the PIN screen", false],
  ["the PIN screen", true],
] as const)("offers Face ID on the lock screen after %s only to someone who set it up (%s)", async (from, faceId) => {
  vi.useFakeTimers();
  actions.noticeUsedKeyLink.mockResolvedValue(false);
  actions.enterPin.mockResolvedValue({error: "pinLocked", minutes: 2});
  await render(from === "a used key"
    ? <KeyAlreadyOpened familyId="family" value="token" typed={false}
      entry={{personId: "rosa", name: "Rosa", familyName: "Family", usedAt: "2030-12-24", available: false, faceId}} organizer="Ana" />
    : <SignInWithPin familyId="family" personId="rosa" name="Rosa" organizer="Ana" backHref="/sign-in" faceId={faceId} />);
  await type("4268");
  await advance(260);
  expect(container.textContent).toContain(en.getIn.locked.title);
  const face = [...container.querySelectorAll("button")].some((node) => node.textContent === en.getIn.locked.face);
  expect(face).toBe(faceId);
});

it.each([true, false])("switches a stale welcome to PIN entry without recording the opening twice (typed: %s)", async (typed) => {
  vi.useFakeTimers();
  const openingId = crypto.randomUUID();
  actions.useKey.mockResolvedValue({error: "usedKey", usedAt: "2030-12-24", noticeQueued: true, openingId});
  actions.enterPin.mockResolvedValue({error: "invalidPin", triesLeft: 4});
  await render(<KeyWelcome familyId="family" value="token" typed={typed}
    entry={{personId: "rosa", name: "Rosa", familyName: "Family", usedAt: null, available: true, preview: "preview", openingId}}
    sender={null} organizer="Ana" />);
  await click(en.getIn.hello.yes);
  await type("4268");
  await advance(260);
  await type("4268");
  await advance(260);
  expect(actions.useKey).toHaveBeenCalledOnce();
  expect(container.textContent).toContain(en.getIn.used.title);
  expect(container.textContent).toContain(en.getIn.used.told.replace("{name}", "Rosa"));
  await type("4268");
  await advance(260);
  expect(actions.enterPin.mock.calls[0][4]).toEqual({value: "token", typed, openingId});
  expect(actions.noticeUsedKeyLink).not.toHaveBeenCalled();
});

function button(label: string) {
  const found = [...container.querySelectorAll("button")].find((node) => node.textContent === label || node.getAttribute("aria-label") === label);
  expect(found, label).toBeDefined();
  return found!;
}

async function click(label: string) {
  await act(async () => button(label).click());
}

async function type(digits: string) {
  for (const digit of digits) await click(digit);
}

async function advance(milliseconds: number) {
  await act(async () => { vi.advanceTimersByTime(milliseconds); });
}

it.each(["refused", "disconnected"])("cleans up a completed %s PIN move while retaining a slow request", async (failure) => {
  vi.useFakeTimers();
  const response = Promise.withResolvers<AuthResult>();
  actions.enterPin.mockReturnValueOnce(response.promise);
  await render(<SignInWithPin familyId="family" personId="rosa" name="Rosa" organizer="Ana" backHref="/sign-in" />);
  const screen = container.querySelector("main");
  await type("4268");
  await advance(260);
  expect(pendingMove()).toBe("fade");
  await advance(30_000);
  expect(pendingMove()).toBe("fade");
  await act(async () => {
    if (failure === "refused") response.resolve({error: "invalidPin", triesLeft: 4});
    else response.reject(new Error("Offline"));
  });
  expect(container.querySelector("[role=alert]")).not.toBeNull();
  expect(container.querySelector("main")).toBe(screen);
  await advance(1000);
  expect(pendingMove()).toBeNull();
  expect(document.documentElement.dataset.move).toBeUndefined();
  expect(button("4").disabled).toBe(false);
});

it.each([true, false])("cleans up a refused key redemption after the request ends (first key: %s)", async (first) => {
  vi.useFakeTimers();
  const response = Promise.withResolvers<AuthResult>();
  actions.useKey.mockReturnValueOnce(response.promise);
  await render(<KeyWelcome familyId="family" value="token" typed={false}
    entry={{personId: "rosa", name: "Rosa", familyName: "Family", available: true, usedAt: null, first}}
    sender={null} organizer="Ana" />);
  await click(en.getIn.hello.yes);
  await type("4268");
  await advance(260);
  await type("4268");
  await advance(260);
  expect(pendingMove()).toBe(first ? "step" : "fade");
  await advance(30_000);
  expect(pendingMove()).toBe(first ? "step" : "fade");
  await act(async () => response.resolve({error: "unavailable"}));
  expect(container.querySelector("h1")?.textContent).toBe(en.getIn.pin.makeTitle);
  await advance(1000);
  expect(pendingMove()).toBeNull();
  expect(document.documentElement.dataset.move).toBeUndefined();
});

it("does not let a completed auth request expire a newer navigation", async () => {
  vi.useFakeTimers();
  const response = Promise.withResolvers<AuthResult>();
  const request = tryAuthAction(() => response.promise, "fade");
  beginMove("push");
  response.resolve({error: "invalidPin"});
  await request;
  await advance(1000);
  expect(pendingMove()).toBe("push");
});

it("keeps a redirected auth move pending for the router", async () => {
  vi.useFakeTimers();
  let navigation: unknown;
  try {
    redirect("/en");
  } catch (error) {
    navigation = error;
  }
  await expect(tryAuthAction(() => Promise.reject(navigation), "fade")).rejects.toBe(navigation);
  await advance(30_000);
  expect(pendingMove()).toBe("fade");
});

function prepareSheet() {
  const sheet = container.querySelector<HTMLDialogElement>("dialog")!;
  sheet.showModal = () => { sheet.open = true; };
  sheet.close = () => { sheet.open = false; };
  const animations: Array<{onfinish: (() => void) | null}> = [];
  for (const element of sheet.querySelectorAll<HTMLElement>(".fge-sheet-body, [data-scrim]")) {
    element.getAnimations = () => [];
    element.animate = () => {
      const animation = {onfinish: null as (() => void) | null, cancel() {}};
      animations.push(animation);
      return animation as unknown as Animation;
    };
  }
  return {
    sheet,
    finish: async () => { await act(async () => { animations.splice(0).forEach((animation) => animation.onfinish?.()); }); },
  };
}

it("submits only the corrected PIN after the settling delay", async () => {
  vi.useFakeTimers();
  const submit = vi.fn().mockResolvedValue({error: "invalidPin", triesLeft: 4});
  await render(<EnterPin title="PIN" lead="Enter" organizer="Rosa" onLocked={vi.fn()} submit={submit} />);
  await type("4267");
  await advance(100);
  await click(en.getIn.pin.delete);
  await click("8");
  await advance(160);
  expect(submit).not.toHaveBeenCalled();
  await advance(100);
  expect(submit).toHaveBeenCalledTimes(1);
  expect((submit.mock.calls[0][0] as FormData).get("pin")).toBe("4268");
});

it("cancels a pending sign-in when leaving the PIN screen", async () => {
  vi.useFakeTimers();
  const submit = vi.fn();
  await render(<EnterPin title="PIN" lead="Enter" organizer="Rosa" onLocked={vi.fn()} submit={submit} />);
  await type("4268");
  await render(<p>Another screen</p>);
  await advance(260);
  expect(submit).not.toHaveBeenCalled();
});

it("cancels PIN completion and blocks input while the used-key recovery sheet is open", async () => {
  vi.useFakeTimers();
  actions.enterPin.mockResolvedValue({error: "pinLocked", minutes: 2});
  await render(<KeyAlreadyOpened familyId="family" value="key" typed={false} organizer="Rosa"
    entry={{personId: "person", name: "Ana", familyName: "Family", available: false, usedAt: "2030-01-01"}} />);
  const {sheet, finish} = prepareSheet();
  await type("4268");
  await advance(100);
  await click(en.getIn.enter.forgot);
  expect(sheet.open).toBe(true);
  expect(button("4").disabled).toBe(true);
  expect(button(en.getIn.pin.delete).disabled).toBe(true);
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", {key: "Backspace", bubbles: true}));
    window.dispatchEvent(new KeyboardEvent("keydown", {key: "9", bubbles: true}));
  });
  await advance(500);
  expect(actions.enterPin).not.toHaveBeenCalled();
  expect(container.querySelector('[data-filled][role="img"]')?.getAttribute("aria-label")).toBe("4 of 4 digits typed");
  expect(sheet.open).toBe(true);
  await click(en.ui.close);
  await finish();
  expect(button("4").disabled).toBe(false);
  await advance(260);
  expect(actions.enterPin).not.toHaveBeenCalled();
  await click(en.getIn.pin.delete);
  await click("8");
  await advance(260);
  expect(actions.enterPin).toHaveBeenCalledTimes(1);
  expect(container.querySelector("h1")?.textContent).toBe(en.getIn.locked.title);
});

it("lets both PIN creation entries be corrected before checking them", async () => {
  vi.useFakeTimers();
  const save = vi.fn().mockResolvedValue(undefined);
  await render(<MakePin save={save} />);
  for (let entry = 0; entry < 2; entry++) {
    await type("4267");
    await advance(100);
    await click(en.getIn.pin.delete);
    await click("8");
    await advance(160);
    expect(save).not.toHaveBeenCalled();
    await advance(100);
    if (entry === 0) expect(container.querySelector("h1")?.textContent).toBe(en.getIn.pin.againTitle);
  }
  expect(save).toHaveBeenCalledExactlyOnceWith("4268");
});

it("cancels pending PIN creation when leaving confirmation", async () => {
  vi.useFakeTimers();
  const save = vi.fn();
  await render(<MakePin save={save} />);
  await type("4268");
  await advance(260);
  await type("4268");
  await render(<p>Another screen</p>);
  await advance(260);
  expect(save).not.toHaveBeenCalled();
});

it("keeps PIN entry available after a transport failure", async () => {
  vi.useFakeTimers();
  const submit = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue({error: "invalidPin", triesLeft: 4});
  await render(<EnterPin title="PIN" lead="Enter" organizer="Rosa" onLocked={vi.fn()} submit={submit} />);
  await type("4268");
  await advance(260);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(en.auth.feedback.connectionFailed);
  expect(button("4").disabled).toBe(false);
  await type("4268");
  await advance(260);
  expect(submit).toHaveBeenCalledTimes(2);
  expect((submit.mock.calls[1][0] as FormData).get("pin")).toBe("4268");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(en.getIn.enter.wrong);
});

it("lets PIN creation restart after a transport failure", async () => {
  vi.useFakeTimers();
  const save = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(undefined);
  await render(<MakePin save={save} />);
  for (let attempt = 0; attempt < 2; attempt++) {
    await type("4268");
    await advance(260);
    await type("4268");
    await advance(260);
    if (attempt === 0) {
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(en.auth.feedback.connectionFailed);
      expect(container.querySelector("h1")?.textContent).toBe(en.getIn.pin.makeTitle);
      expect(button("4").disabled).toBe(false);
    }
  }
  expect(save.mock.calls).toEqual([["4268"], ["4268"]]);
});

class NavigationBoundary extends Component<{children: ReactNode; onError: (error: Error) => void}, {failed: boolean}> {
  state = {failed: false};
  static getDerivedStateFromError() { return {failed: true}; }
  componentDidCatch(error: Error) { this.props.onError(error); }
  render() { return this.state.failed ? <p>Navigation handled</p> : this.props.children; }
}

it.each(["enter", "make"])("preserves Next.js redirects from %s PIN actions", async (flow) => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  let navigation: unknown;
  try {
    redirect("/en/account");
  } catch (error) {
    navigation = error;
  }
  const action = vi.fn().mockRejectedValue(navigation);
  const caught = vi.fn();
  await render(<NavigationBoundary onError={caught}>
    {flow === "enter"
      ? <EnterPin title="PIN" lead="Enter" organizer="Rosa" onLocked={vi.fn()} submit={action} />
      : <MakePin save={action} />}
  </NavigationBoundary>);
  await type("4268");
  await advance(260);
  if (flow === "make") {
    await type("4268");
    await advance(260);
  }
  expect(caught).toHaveBeenCalledExactlyOnceWith(navigation);
  expect(container.textContent).toBe("Navigation handled");
});

it.each(["returning", "used-key"])("counts down a %s lock and restores PIN entry without reloading", async (entry) => {
  vi.useFakeTimers();
  actions.enterPin.mockResolvedValueOnce({error: "pinLocked", minutes: 2}).mockResolvedValue({error: "invalidPin", triesLeft: 4});
  await render(entry === "returning"
    ? <SignInWithPin familyId="family" personId="person" name="Ana" organizer="Rosa" backHref="/sign-in" />
    : <KeyAlreadyOpened familyId="family" value="key" typed={false} organizer="Rosa"
      entry={{personId: "person", name: "Ana", familyName: "Family", available: false, usedAt: "2030-01-01"}} />);
  await type("4268");
  await advance(260);
  expect(container.querySelector('[role="img"][aria-label="Try again in 2 minutes"]')).not.toBeNull();
  await advance(60_000);
  expect(container.querySelector('[role="img"][aria-label="Try again in 1 minute"]')).not.toBeNull();
  expect([...container.querySelectorAll("button")].some((node) => node.textContent === en.getIn.locked.retry)).toBe(false);
  vi.setSystemTime(Date.now() + 60_000);
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(container.textContent).toContain(en.getIn.locked.ready);
  await click(en.getIn.locked.retry);
  expect(container.querySelector("[data-keypad]")).not.toBeNull();
  await type("4268");
  await advance(260);
  expect(actions.enterPin).toHaveBeenCalledTimes(2);
  if (entry === "used-key") {
    expect(actions.noticeUsedKeyLink).toHaveBeenCalledOnce();
    const openingId = actions.noticeUsedKeyLink.mock.calls[0][1];
    expect(actions.enterPin.mock.calls.map((call) => call[4]))
      .toEqual(Array.from({length: 2}, () => ({value: "key", typed: false, openingId})));
  }
});

it.each([
  ["eu", "", "38", "39"],
  ["us-kids", "", "1C", "2C"],
  ["uk", "7.5", "8", "8.5"],
  ["us-women", "7.5", "8", "8.5"],
  ["us-men", "7.5", "8", "8.5"],
])("steps through %s shoe sizes", async (system, initial, first, second) => {
  await render(<SizesStep personStepAvailable ownerId="person" initial={{noClothes: false, sizes: {shoeSystem: system, shoes: initial}}} profileHref="/profile" />);
  await click(en.getIn.sizes.bigger);
  expect(lists.saveProfileField).toHaveBeenLastCalledWith("person", "shoes", first, "size");
  await click(en.getIn.sizes.bigger);
  expect(lists.saveProfileField).toHaveBeenLastCalledWith("person", "shoes", second, "size");
  await click(en.getIn.sizes.smaller);
  expect(lists.saveProfileField).toHaveBeenLastCalledWith("person", "shoes", first, "size");
});

it.each(["us-women", "us-men"])("clamps %s at the adult maximum instead of stepping into youth sizes", async (system) => {
  await render(<SizesStep personStepAvailable ownerId="person" initial={{noClothes: false, sizes: {shoeSystem: system, shoes: "13.5"}}} profileHref="/profile" />);
  await click(en.getIn.sizes.bigger);
  await click(en.getIn.sizes.bigger);
  expect(lists.saveProfileField.mock.calls.map((call) => call[2])).toEqual(["13.5", "13.5"]);
  await click(en.getIn.sizes.smaller);
  expect(lists.saveProfileField).toHaveBeenLastCalledWith("person", "shoes", "13", "size");
});

async function chooseSize(field: string, value: string) {
  await act(async () => container.querySelector<HTMLInputElement>(`input[name="${field}"][value="${value}"]`)!.click());
}

it.each(["returned", "transport"])("restores the saved size after a %s failure so the same choice can be retried", async (failure) => {
  if (failure === "transport") lists.saveProfileField.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  else lists.saveProfileField.mockResolvedValueOnce({error: "could-not-save"});
  await render(<SizesStep personStepAvailable ownerId="person" initial={{noClothes: false, sizes: {tops: "S"}}} profileHref="/profile" />);
  await chooseSize("tops", "M");
  expect(container.querySelector<HTMLInputElement>('input[name="tops"]:checked')?.value).toBe("S");
  await chooseSize("tops", "M");
  expect(container.querySelector<HTMLInputElement>('input[name="tops"]:checked')?.value).toBe("M");
  expect(lists.saveProfileField.mock.calls).toEqual([
    ["person", "tops", "M", "size"], ["person", "tops", "M", "size"],
  ]);
});

it.each(["returned", "transport"])("restores the clothing preference after a %s failure", async (failure) => {
  if (failure === "transport") lists.saveProfileField.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  else lists.saveProfileField.mockResolvedValueOnce({error: "could-not-save"});
  await render(<SizesStep personStepAvailable ownerId="person" initial={{noClothes: false, sizes: {}}} profileHref="/profile" />);
  await click(en.getIn.sizes.noClothes);
  expect(button(en.getIn.sizes.noClothes).getAttribute("aria-checked")).toBe("false");
  await click(en.getIn.sizes.noClothes);
  expect(button(en.getIn.sizes.noClothes).getAttribute("aria-checked")).toBe("true");
  expect(lists.saveProfileField).toHaveBeenCalledTimes(2);
});

it.each([false, true])("keeps newer choices visible and rolls failed writes back to the last saved size (earlier save: %s)", async (earlierSaved) => {
  const first = Promise.withResolvers<object>();
  const second = Promise.withResolvers<object>();
  lists.saveProfileField.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  await render(<SizesStep personStepAvailable ownerId="person" initial={{noClothes: false, sizes: {tops: "S"}}} profileHref="/profile" />);
  await chooseSize("tops", "M");
  await chooseSize("tops", "L");
  expect(lists.saveProfileField).toHaveBeenCalledTimes(1);
  expect(container.querySelector<HTMLInputElement>('input[name="tops"]:checked')?.value).toBe("L");
  await act(async () => first.resolve(earlierSaved ? {status: "saved"} : {error: "could-not-save"}));
  expect(lists.saveProfileField).toHaveBeenCalledTimes(2);
  expect(container.querySelector<HTMLInputElement>('input[name="tops"]:checked')?.value).toBe("L");
  await act(async () => second.resolve({error: "could-not-save"}));
  expect(container.querySelector<HTMLInputElement>('input[name="tops"]:checked')?.value).toBe(earlierSaved ? "M" : "S");
  await chooseSize("tops", "L");
  expect(lists.saveProfileField).toHaveBeenCalledTimes(3);
  expect(container.querySelector<HTMLInputElement>('input[name="tops"]:checked')?.value).toBe("L");
});

it("does not overwrite a custom shoe size edited while an older save fails", async () => {
  const first = Promise.withResolvers<object>();
  lists.saveProfileField.mockReturnValueOnce(first.promise);
  await render(<SizesStep personStepAvailable ownerId="person" initial={{noClothes: false, sizes: {shoeSystem: "other", shoes: "Small"}}} profileHref="/profile" />);
  const field = container.querySelector<HTMLInputElement>('[aria-labelledby="shoes"] input')!;
  await editField('[aria-labelledby="shoes"] input', "Medium");
  await act(async () => { field.dispatchEvent(new FocusEvent("focusout", {bubbles: true})); });
  await editField('[aria-labelledby="shoes"] input', "Large");
  await act(async () => first.resolve({error: "could-not-save"}));
  expect(field.value).toBe("Large");
  await act(async () => { field.dispatchEvent(new FocusEvent("focusout", {bubbles: true})); });
  expect(lists.saveProfileField).toHaveBeenLastCalledWith("person", "shoes", "Large", "size");
});

it("clears the stored shoe size before changing systems and waits for a new selection", async () => {
  const persisted: Record<string, string> = {shoeSystem: "us-women", shoes: "7.5"};
  const cleared = Promise.withResolvers<void>();
  lists.saveProfileField.mockImplementation(async (_owner, field, value) => {
    if (field === "shoes" && value === "") await cleared.promise;
    persisted[field] = value;
    return {status: "saved"};
  });
  await render(<SizesStep personStepAvailable ownerId="person" initial={{noClothes: false, sizes: {...persisted}}} profileHref="/profile" />);
  const sheet = prepareSheet();
  await click(en.getIn.sizes.system["us-women"]);
  await act(async () => container.querySelector<HTMLInputElement>('input[name="shoeSystem"][value="eu"]')!.click());
  await sheet.finish();
  expect(button(en.getIn.sizes.bigger).disabled).toBe(true);
  expect(lists.saveProfileField).toHaveBeenCalledExactlyOnceWith("person", "shoes", "", "size");
  await act(async () => cleared.resolve());
  expect(persisted).toEqual({shoeSystem: "eu", shoes: ""});
  expect(container.querySelector('[aria-labelledby="shoes"] [aria-live="polite"]')?.textContent).toBe(en.getIn.sizes.pickOne);
  await click(en.getIn.sizes.next);
  expect(persisted.shoes).toBe("");
  await click(en.getIn.sizes.bigger);
  expect(persisted).toEqual({shoeSystem: "eu", shoes: "38"});
});

it("keeps the old system if clearing its saved size fails", async () => {
  lists.saveProfileField.mockResolvedValue({error: "could-not-save"});
  await render(<SizesStep personStepAvailable ownerId="person" initial={{noClothes: false, sizes: {shoeSystem: "us-women", shoes: "7.5"}}} profileHref="/profile" />);
  const sheet = prepareSheet();
  await click(en.getIn.sizes.system["us-women"]);
  await act(async () => container.querySelector<HTMLInputElement>('input[name="shoeSystem"][value="eu"]')!.click());
  await sheet.finish();
  expect(lists.saveProfileField).toHaveBeenCalledExactlyOnceWith("person", "shoes", "", "size");
  expect(button(en.getIn.sizes.system["us-women"]).disabled).toBe(false);
  expect(container.querySelector('[aria-labelledby="shoes"] [aria-live="polite"]')?.textContent).toBe("7½");
});

it("waits for earlier size writes before clearing shoes for a new system", async () => {
  const first = Promise.withResolvers<object>();
  lists.saveProfileField.mockReturnValueOnce(first.promise);
  await render(<SizesStep personStepAvailable ownerId="person" initial={{noClothes: false, sizes: {shoeSystem: "us-women", shoes: "7.5"}}} profileHref="/profile" />);
  await click(en.getIn.sizes.bigger);
  const {finish} = prepareSheet();
  await click(en.getIn.sizes.system["us-women"]);
  await chooseSize("shoeSystem", "eu");
  await finish();
  expect(lists.saveProfileField).toHaveBeenCalledTimes(1);
  await act(async () => first.resolve({status: "saved"}));
  expect(lists.saveProfileField.mock.calls).toEqual([
    ["person", "shoes", "8", "size"],
    ["person", "shoes", "", "size"],
    ["person", "shoeSystem", "eu", "size"],
  ]);
  expect(container.querySelector('[aria-labelledby="shoes"] [aria-live="polite"]')?.textContent).toBe(en.getIn.sizes.pickOne);
});

it.each([
  ["forgotPin", "Ask Rosa for a new key", "resetRequested"],
  ["reportUsedKey", en.getIn.used.never, "keyDisputed"],
] as const)("keeps %s refusals visible and closes recovery only after success", async (action, label, success) => {
  actions[action].mockResolvedValueOnce({error: "tryLater"}).mockResolvedValue({success});
  await render(<KeyAlreadyOpened familyId="family" value="key" typed={false} organizer="Rosa"
    entry={{personId: "person", name: "Ana", familyName: "Family", available: false, usedAt: "2030-01-01"}} />);
  const {sheet, finish} = prepareSheet();
  await click(en.getIn.enter.forgot);
  expect(sheet.open).toBe(true);
  await click(label);
  await finish();
  expect(sheet.open).toBe(true);
  expect(sheet.querySelector('[role="alert"]')?.textContent).toBe(en.auth.feedback.tryLater);
  await click(label);
  await finish();
  expect(sheet.open).toBe(false);
  expect(container.querySelector('[role="status"]')?.textContent).toBe(en.auth.feedback[success]);
});

it.each([
  ["reportUsedKey", en.getIn.used.never, "keyDisputed", "forgotPin", "Ask Rosa for a new key", "resetRequested"],
  ["forgotPin", "Ask Rosa for a new key", "resetRequested", "reportUsedKey", en.getIn.used.never, "keyDisputed"],
] as const)("allows both recovery actions when %s finishes first", async (first, firstLabel, firstSuccess, second, secondLabel, secondSuccess) => {
  actions[first].mockResolvedValue({success: firstSuccess});
  actions[second].mockResolvedValue({success: secondSuccess});
  await render(<KeyAlreadyOpened familyId="family" value="key" typed={false} organizer="Rosa"
    entry={{personId: "person", name: "Ana", familyName: "Family", available: false, usedAt: "2030-01-01"}} />);
  const {sheet, finish} = prepareSheet();
  await click(en.getIn.enter.forgot);
  await click(firstLabel);
  await finish();
  expect(sheet.open).toBe(false);
  await click(en.getIn.enter.forgot);
  expect(button(firstLabel).disabled).toBe(true);
  expect(button(secondLabel).disabled).toBe(false);
  await click(secondLabel);
  await finish();
  expect(actions[first]).toHaveBeenCalledTimes(1);
  expect(actions[second]).toHaveBeenCalledTimes(1);
  await click(en.getIn.enter.forgot);
  expect(button(firstLabel).disabled).toBe(true);
  expect(button(secondLabel).disabled).toBe(true);
});

async function editField(selector: string, value: string) {
  await act(async () => {
    const field = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
    const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", {bubbles: true}));
  });
}

async function editLink(value: string) {
  await editField('[name="link"]', value);
}

const recoveryFlows = [
  ["forgot", "forgotPin", "Ask Rosa for a new key"],
  ["locked", "forgotPin", "Ask Rosa for a new PIN"],
  ["request", "forgotPin", "Ask Rosa for a new key"],
  ["report", "reportUsedKey", en.getIn.used.never],
  ["code", "previewCode", en.auth.checkCode],
] as const;
type RecoveryFlow = typeof recoveryFlows[number][0];

async function prepareRecovery(flow: RecoveryFlow, onError?: (error: Error) => void) {
  const screen = flow === "code"
    ? <CodeEntry familyId="family" backHref="/sign-in" sender={null} organizer="Rosa" names={[]} />
    : flow === "request" || flow === "report"
      ? <KeyAlreadyOpened familyId="family" value="key" typed={false} organizer="Rosa"
        entry={{personId: "person", name: "Ana", familyName: "Family", available: false, usedAt: "2030-01-01"}} />
      : <SignInWithPin familyId="family" personId="person" name="Ana" organizer="Rosa" backHref="/sign-in" />;
  await render(onError ? <NavigationBoundary onError={onError}>{screen}</NavigationBoundary> : screen);
  let finish = () => Promise.resolve();
  if (flow === "request" || flow === "report") {
    finish = prepareSheet().finish;
    await click(en.getIn.enter.forgot);
  } else if (flow === "forgot") {
    await click(en.getIn.enter.forgot);
  } else if (flow === "locked") {
    actions.enterPin.mockResolvedValue({error: "pinLocked", minutes: 2});
    await type("4268");
    await advance(260);
  } else {
    await editField('input[name="code"]', "AAAAAA");
  }
  return async (label: string) => {
    if (flow === "code") await act(async () => { container.querySelector("form")!.requestSubmit(); });
    else await click(label);
    await finish();
  };
}

it.each(recoveryFlows)("shows %s transport failures and allows another attempt", async (flow, action, label) => {
  vi.useFakeTimers();
  actions[action].mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue({error: "tryLater"});
  const submit = await prepareRecovery(flow);
  await submit(label);
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(en.auth.feedback.connectionFailed);
  expect(button(label).disabled).toBe(false);
  await submit(label);
  expect(actions[action]).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(en.auth.feedback.tryLater);
});

it.each(recoveryFlows)("preserves redirects from %s recovery actions", async (flow, action, label) => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  let navigation: unknown;
  try {
    redirect("/en/sign-in");
  } catch (error) {
    navigation = error;
  }
  actions[action].mockRejectedValue(navigation);
  const caught = vi.fn();
  const submit = await prepareRecovery(flow, caught);
  await submit(label);
  expect(caught).toHaveBeenCalledExactlyOnceWith(navigation);
  expect(container.textContent).toBe("Navigation handled");
});

it("ignores a code-preview transport failure after the entered code changes", async () => {
  const first = Promise.withResolvers<object>();
  actions.previewCode.mockReturnValueOnce(first.promise).mockResolvedValue({error: "unavailable"});
  await render(<CodeEntry familyId="family" backHref="/sign-in" sender={null} organizer="Rosa" names={[]} />);
  await editField('input[name="code"]', "AAAAAA");
  await act(async () => { container.querySelector("form")!.requestSubmit(); });
  await editField('input[name="code"]', "BBBBBB");
  await act(async () => first.reject(new TypeError("Failed to fetch")));
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(button(en.auth.checkCode).disabled).toBe(false);
  await act(async () => { container.querySelector("form")!.requestSubmit(); });
  expect(actions.previewCode).toHaveBeenLastCalledWith("family", "BBBBBB");
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(en.auth.feedback.unavailable);
});

const preview: PreviewState = {card: {url: "https://shop.example/gift", title: "A sweater", store: "Shop", icon: "shop", price: null}};

it("opens onboarding's add step on the paste field, with writing it in yourself under it", async () => {
  vi.useFakeTimers();
  await render(<AddStep ownerId="person" />);
  const field = container.querySelector<HTMLTextAreaElement>('textarea[name="link"]')!;
  expect(field).not.toBeNull();
  expect(document.activeElement).not.toBe(field);
  expect(container.querySelector('input[name="title"]')).toBeNull();
  // nothing is required: until a link is pasted, the one button goes on to the home-screen step
  const links = () => [...container.querySelectorAll("a")].map((link) => ({text: link.textContent, href: link.getAttribute("href")}));
  expect(container.querySelector('button[type="submit"]')).toBeNull();
  expect(links()).toContainEqual({text: en.getIn.add.nextHomeScreen, href: "/welcome/home-screen"});
  await editLink("https://shop.example/gift");
  expect(links()).toContainEqual({text: en.getIn.add.later, href: "/welcome/home-screen"});
  expect(container.textContent).not.toContain(en.getIn.paste.yourself);
  await editLink("");
  await click(en.getIn.paste.yourself);
  expect(container.querySelector('textarea[name="link"]')).toBeNull();
  expect(container.querySelector('input[name="title"]')).not.toBeNull();
  expect(container.textContent).toContain(en.getIn.add.photo);
  await click(en.getIn.add.paste);
  expect(document.activeElement).toBe(container.querySelector('textarea[name="link"]'));
});

it.each([
  "https://shop.example/gift",
  "Look at this mug https://shop.example.com/p/123",
  "A sweater\nhttps://shop.example/gift\nSize M",
  "shop.example:443/gift",
  "https://[2606:4700:4700::1111]/gift",
].flatMap((link) => ["before", "during"].map((timing) => ({link, timing}))))("saves onboarding link $link $timing its preview loads", async ({link, timing}) => {
  vi.useFakeTimers();
  const response = Promise.withResolvers<PreviewState>();
  const saved = Promise.withResolvers<{added: boolean; pictureComing: boolean}>();
  previews.mockReturnValueOnce(response.promise);
  welcome.addFirstThing.mockReturnValueOnce(saved.promise);
  await render(<><AddStep ownerId="person" /><ToastHost undoLabel="Undo" /></>);
  expect(container.querySelector('button[type="submit"]')).toBeNull();
  await editLink(link);
  expect(button(en.getIn.add.add).disabled).toBe(false);
  if (timing === "during") {
    await advance(500);
    expect(fetch).toHaveBeenCalledWith("/en/lists/person/link-preview", expect.objectContaining({
      method: "POST", body: JSON.stringify({link}),
    }));
  }

  await act(async () => { container.querySelector("form")!.requestSubmit(); });
  expect(welcome.addFirstThing).toHaveBeenCalledOnce();
  const form = welcome.addFirstThing.mock.calls[0][2] as FormData;
  expect(form.get("link")).toBe(link);
  expect(form.get("kind")).toBe("link");
  expect(button(en.getIn.add.add).disabled).toBe(true);
  if (timing === "during") {
    expect(vi.mocked(fetch).mock.calls[0][1]?.signal?.aborted).toBe(true);
  } else {
    await advance(500);
    expect(fetch).not.toHaveBeenCalled();
  }
  expect(lists.previewItemLink).not.toHaveBeenCalled();

  await act(async () => saved.resolve({added: true, pictureComing: true}));
  expect(container.querySelector(".fge-toast")?.textContent).toBe(en.lists.pictureComingSub);
  expect(router.push).toHaveBeenCalledExactlyOnceWith("/welcome/home-screen");
  if (timing === "during") {
    await act(async () => response.resolve(preview));
    expect(container.querySelector("h2")).toBeNull();
  }
});

it.each([
  "", "https://", "not a link", "ftp://shop.example/gift", "https://user:pass@shop.example/gift",
  "http://localhost/gift", "http://10.0.0.1/gift", "http://[::1]/gift",
])(
  "keeps Add disabled for an invalid onboarding link %s", async (link) => {
    vi.useFakeTimers();
    await render(<AddStep ownerId="person" />);
    await editLink(link);
    await advance(500);
    // an empty field has no Add at all, only the way on; anything typed keeps Add disabled
    const add = container.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (link === "") expect(add).toBeNull();
    else {
      expect(add).not.toBeNull();
      expect(add!.disabled).toBe(true);
    }
    expect(fetch).not.toHaveBeenCalled();
  },
);

it.each(["en", "es"] as const)("keeps saving the main action for a written onboarding wish in %s", async (locale) => {
  const t = (locale === "es" ? es : en).getIn;
  welcome.addFirstThing.mockResolvedValueOnce({added: true});
  await render(<AddStep ownerId="person" />, locale);
  await click(t.paste.yourself);
  const next = () => [...container.querySelectorAll("a")].find((link) => link.textContent === t.add.nextHomeScreen);
  expect(next()?.getAttribute("href")).toBe("/welcome/home-screen");
  await editField('input[name="title"]', "Wool socks");
  expect(next()).toBeUndefined();
  const later = [...container.querySelectorAll("a")].find((link) => link.textContent === t.add.later);
  expect(later?.getAttribute("href")).toBe("/welcome/home-screen");
  expect(button(t.add.add).disabled).toBe(false);
  await editField('input[name="title"]', " ");
  expect(next()).toBeDefined();
  await editField('input[name="title"]', "Wool socks");
  await act(async () => { container.querySelector("form")!.requestSubmit(); });
  expect((welcome.addFirstThing.mock.calls[0][2] as FormData).get("title")).toBe("Wool socks");
  expect(router.push).toHaveBeenCalledExactlyOnceWith("/welcome/home-screen");
});

it("shows a rejected link preview as a failure and recovers after the link is edited", async () => {
  vi.useFakeTimers();
  const result = Promise.withResolvers<PreviewState>();
  previews.mockReturnValueOnce(result.promise).mockResolvedValue(preview);
  await render(<AddStep ownerId="person" />);
  await editLink("https://shop.example/first");
  await advance(500);
  expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  await act(async () => result.reject(new Error("offline")));
  expect(container.querySelector('[aria-busy="true"]')).toBeNull();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(en.getIn.paste.failed);
  expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);
  await editLink("https://shop.example/second");
  await advance(500);
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(button(en.getIn.add.add).disabled).toBe(false);
});

it("ignores a stale preview rejection after a newer link has loaded", async () => {
  vi.useFakeTimers();
  const first = Promise.withResolvers<PreviewState>();
  previews.mockReturnValueOnce(first.promise).mockResolvedValue(preview);
  await render(<AddStep ownerId="person" />);
  await editLink("https://old.example/gift");
  await advance(500);
  await editLink("https://shop.example/gift");
  await advance(500);
  await act(async () => first.reject(new Error("offline")));
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(button(en.getIn.add.add).disabled).toBe(false);
  expect(container.querySelector("h2")?.textContent).toBe("A sweater");
});

it.each(["returned", "transport"])("preserves a written title after a %s save failure and submits it again", async (failure) => {
  if (failure === "transport") welcome.addFirstThing.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await render(<AddStep ownerId="person" />);
  await click(en.getIn.paste.yourself);
  await editField('input[name="title"]', "Gift card for coffee");
  for (let attempt = 0; attempt < 2; attempt++) {
    await act(async () => { container.querySelector("form")!.requestSubmit(); });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(en.getIn.add.failed);
    expect(container.querySelector<HTMLInputElement>('input[name="title"]')?.value).toBe("Gift card for coffee");
  }
  expect(welcome.addFirstThing.mock.calls.map((call) => [call[0], (call[2] as FormData).get("title")])).toEqual([
    ["person", "Gift card for coffee"], ["person", "Gift card for coffee"],
  ]);
});

it.each(["returned", "transport"])("preserves the link note when retrying a %s save failure", async (failure) => {
  vi.useFakeTimers();
  if (failure === "transport") welcome.addFirstThing.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  previews.mockResolvedValue(preview);
  await render(<AddStep ownerId="person" />);
  await editLink("https://shop.example/gift");
  await advance(500);
  await editField('input[name="note"]', "Blue, size M");
  for (let attempt = 0; attempt < 2; attempt++) {
    await act(async () => { container.querySelector("form")!.requestSubmit(); });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(en.getIn.add.failed);
    expect(container.querySelector<HTMLInputElement>('input[name="note"]')?.value).toBe("Blue, size M");
  }
  expect(welcome.addFirstThing.mock.calls.map((call) => {
    const form = call[2] as FormData;
    return [call[0], form.get("link"), form.get("note")];
  })).toEqual([
    ["person", "https://shop.example/gift", "Blue, size M"],
    ["person", "https://shop.example/gift", "Blue, size M"],
  ]);
});

it.each(["before", "during"])("submits the note when saving %s a replacement preview loads", async (timing) => {
  vi.useFakeTimers();
  const response = Promise.withResolvers<PreviewState>();
  previews.mockResolvedValueOnce(preview).mockReturnValueOnce(response.promise);
  await render(<AddStep ownerId="person" />);
  await editLink("https://shop.example/gift");
  await advance(500);
  await editField('input[name="note"]', "Blue, size M");
  await editLink("https://shop.example/replacement");
  expect(container.querySelector('input[name="note"]')).toBeNull();
  if (timing === "during") await advance(500);

  for (let attempt = 0; attempt < 2; attempt++) {
    await act(async () => { container.querySelector("form")!.requestSubmit(); });
    const form = welcome.addFirstThing.mock.calls[attempt][2] as FormData;
    expect(form.get("link")).toBe("https://shop.example/replacement");
    expect(form.getAll("note")).toEqual(["Blue, size M"]);
  }
  await act(async () => response.resolve(preview));
  expect(container.querySelector('input[name="note"]')).toBeNull();
});

async function selectPhoto(file: File) {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", {configurable: true, value: [file]});
  await act(async () => { input.dispatchEvent(new Event("change", {bubbles: true})); });
}

it.each(["words", "photo", "link"])("preserves framework redirects when submitting a %s draft", async (mode) => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  let navigation: unknown;
  try {
    redirect("/en/sign-in");
  } catch (error) {
    navigation = error;
  }
  welcome.addFirstThing.mockRejectedValueOnce(navigation);
  const caught = vi.fn();
  await render(<NavigationBoundary onError={caught}><AddStep ownerId="person" /></NavigationBoundary>);
  if (mode === "link") {
    previews.mockResolvedValue(preview);
    await editLink("https://shop.example/gift");
    await advance(500);
  } else {
    await click(en.getIn.paste.yourself);
    if (mode === "photo") await selectPhoto(new File(["photo"], "photo.jpg", {type: "image/jpeg"}));
    await editField('input[name="title"]', "A sweater");
  }
  await act(async () => { container.querySelector("form")!.requestSubmit(); });
  expect(caught).toHaveBeenCalledExactlyOnceWith(navigation);
  expect(container.textContent).toBe("Navigation handled");
});

it.each(["returned", "transport"])("prepares a large camera photo and preserves it after a %s save failure", async (failure) => {
  if (failure === "transport") welcome.addFirstThing.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  const decoded = Promise.withResolvers<void>();
  vi.stubGlobal("Image", class {
    naturalWidth = 4000;
    naturalHeight = 3000;
    decode = () => decoded.promise;
  });
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({drawImage} as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, callback) {
    expect([this.width, this.height]).toEqual([1500, 1125]);
    callback(new Blob([new Uint8Array(100_000)], {type: "image/jpeg"}));
  });
  await render(<AddStep ownerId="person" />);
  await click(en.getIn.paste.yourself);
  await selectPhoto(new File([new Uint8Array(6_000_000)], "camera.jpg", {type: "image/jpeg"}));
  expect(button(en.getIn.add.add).disabled).toBe(true);
  expect(container.textContent).toContain(en.lists.preparingPhoto);
  await act(async () => decoded.resolve());
  expect(button(en.getIn.add.add).disabled).toBe(false);
  expect(drawImage).toHaveBeenCalledTimes(1);
  await editField('input[name="title"]', "A sweater");
  await act(async () => { container.querySelector("form")!.requestSubmit(); });
  const data = welcome.addFirstThing.mock.calls[0][2] as FormData;
  expect(welcome.addFirstThing.mock.calls[0][0]).toBe("person");
  expect(data.get("kind")).toBe("photo");
  expect(data.get("title")).toBe("A sweater");
  expect(data.getAll("photo")).toHaveLength(1);
  expect(data.get("photo")).toMatchObject({name: "photo.jpg", type: "image/jpeg", size: 100_000});
  expect(container.querySelector<HTMLInputElement>('input[name="title"]')?.value).toBe("A sweater");
  await act(async () => { container.querySelector("form")!.requestSubmit(); });
  const retried = welcome.addFirstThing.mock.calls[1][2] as FormData;
  expect(retried.get("title")).toBe("A sweater");
  expect(retried.get("photo")).toEqual(data.get("photo"));
  await render(<p>Another screen</p>);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo");
});

it("shows preparation failures without uploading the original", async () => {
  vi.stubGlobal("Image", class {decode = () => Promise.reject(new Error("unsupported image"));});
  await render(<AddStep ownerId="person" />);
  await click(en.getIn.paste.yourself);
  await selectPhoto(new File([new Uint8Array(6_000_000)], "camera.jpg", {type: "image/jpeg"}));
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(en.getIn.add.failed);
  expect(button(en.getIn.add.add).disabled).toBe(true);
  expect(welcome.addFirstThing).not.toHaveBeenCalled();
  await click(en.getIn.hello.helperBack);
  await editField('input[name="title"]', "A sweater");
  await act(async () => { container.querySelector("form")!.requestSubmit(); });
  const data = welcome.addFirstThing.mock.calls[0][2] as FormData;
  expect(data.get("kind")).toBe("note");
  expect(data.get("photo")).toBeNull();
});
