// @vitest-environment jsdom
import {act} from "react";
import {createRoot, type Root} from "react-dom/client";
import {afterEach, beforeAll, beforeEach, expect, it, vi} from "vitest";
import {MoveSettle} from "@/components/ui/motion/move-settle";
import {beginMove, goBack, openFrom, pendingMove, settleMove, swipeBack} from "@/components/ui/motion/page-motion";

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

let completion: ReturnType<typeof Promise.withResolvers<void>>;
let active = false;
let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  document.startViewTransition = (options) => {
    active = true;
    const update = typeof options === "function" ? options : options?.update;
    const updateCallbackDone = Promise.resolve().then(update);
    return {
      finished: completion.promise.finally(() => { active = false; }),
      ready: updateCallbackDone,
      updateCallbackDone,
    } as ViewTransition;
  };
});

async function show(path = window.location.pathname + window.location.search) {
  window.history.replaceState(null, "", path);
  await act(async () => root.render(
    <main>
      <MoveSettle />
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- Native anchor fixture exercises pass lookup without a router. */}
      <a data-pass="" href="/en/exchanges/x">Your person</a>
      <form data-move="back" onSubmit={(event) => event.preventDefault()}><button>Save</button></form>
    </main>,
  ));
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("CSS", {supports: () => true});
  vi.spyOn(document.documentElement, "matches").mockImplementation(() => active);
  completion = Promise.withResolvers<void>();
  active = false;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await show("/en");
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  active = false;
  settleMove();
  vi.runAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(["finished", "cancelled"])("settles a retained screen's form move when playback is %s", async (outcome) => {
  const screen = container.querySelector("main");
  await act(async () => container.querySelector("form")!.requestSubmit());
  await show();
  vi.advanceTimersByTime(30_000);
  expect(pendingMove()).toBe("back");
  document.startViewTransition();
  vi.advanceTimersByTime(1000);
  expect(pendingMove()).toBe("back");
  await act(async () => {
    if (outcome === "finished") completion.resolve();
    else completion.reject(new Error("Cancelled"));
  });
  expect(container.querySelector("main")).toBe(screen);
  expect(pendingMove()).toBeNull();
  expect(document.documentElement.dataset.move).toBeUndefined();
});

it("settles a query-only navigation that retains its screen", async () => {
  await show("/en/lists?done=added");
  const screen = container.querySelector("main");
  beginMove("tab");
  await show("/en/lists");
  expect(container.querySelector("main")).toBe(screen);
  expect(pendingMove()).toBeNull();
  expect(document.documentElement.dataset.move).toBeUndefined();
});

it("keeps a committed retained screen's move until its playback finishes", async () => {
  await show("/en/lists?done=added");
  beginMove("tab");
  document.startViewTransition();
  await show("/en/lists");
  vi.advanceTimersByTime(1000);
  expect(pendingMove()).toBe("tab");
  await act(async () => completion.resolve());
  expect(pendingMove()).toBeNull();
});

it("does not let an older playback clear a newer server request", async () => {
  beginMove("tab");
  document.startViewTransition();
  beginMove("back");
  await act(async () => completion.resolve());
  vi.advanceTimersByTime(30_000);
  expect(pendingMove()).toBe("back");
  expect(document.documentElement.dataset.move).toBe("back");
});

function passOnScreen() {
  const pass = container.querySelector<HTMLElement>("[data-pass]")!;
  pass.getBoundingClientRect = () => new DOMRect(20, 330, 362, 160);
  Object.defineProperties(pass, {offsetWidth: {value: 362}, offsetHeight: {value: 160}});
  return pass;
}

it("keeps the opening for the visit that grew out of the pass", async () => {
  openFrom(passOnScreen(), "/exchanges/x");
  await show("/en/exchanges/x");
  goBack("/");
  document.startViewTransition();
  await show("/en");
  expect(pendingMove()).toBe("close");
  expect(document.documentElement.style.getPropertyValue("--move-height")).toBe("160px");
  await act(async () => completion.resolve());
  vi.advanceTimersToNextFrame();
  expect(pendingMove()).toBeNull();
});

it.each(["swipe", "back", "browser"])("retires a pass opening after a completed %s return", async (method) => {
  openFrom(passOnScreen(), "/exchanges/x");
  await show("/en/exchanges/x");
  if (method === "swipe") swipeBack(200, 402);
  else if (method === "back") goBack("/family");
  else window.dispatchEvent(new PopStateEvent("popstate"));
  await show(method === "back" ? "/en/family" : "/en");

  beginMove("push");
  await show("/en/exchanges/x");
  goBack("/");
  document.startViewTransition();
  await show("/en");
  expect(pendingMove()).toBe("back");
  expect(document.documentElement.style.getPropertyValue("--move-height")).toBe("");
  await act(async () => completion.resolve());
  expect(pendingMove()).toBeNull();
});
