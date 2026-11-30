// @vitest-environment jsdom
import {act, type ComponentProps} from "react";
import {createRoot, type Root} from "react-dom/client";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import {AppLink, startMove, useMoveRouter} from "@/components/ui/navigation";
import {beginMove, pendingMove, settleMove} from "@/components/ui/motion/page-motion";

const {push, replace} = vi.hoisted(() => ({push: vi.fn(), replace: vi.fn()}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({transitionTypes, onClick, ...props}: ComponentProps<"a"> & {transitionTypes?: string[]}) => (
    <a {...props} data-transition={transitionTypes?.join(" ")} onClick={(event) => {
      onClick?.(event);
      event.preventDefault();
    }} />
  ),
  useRouter: () => ({push, replace}),
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.history.replaceState(null, "", "/en");
  push.mockReset();
  replace.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  settleMove();
  vi.runAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(["/en", "/en/", "/en#top"])("does not leave a move pending after tapping the current screen %s", async (href) => {
  await act(async () => root.render(<AppLink href={href} transition="tab">Home</AppLink>));
  await act(async () => container.querySelector("a")!.click());
  expect(pendingMove()).toBeNull();
  expect(document.documentElement.dataset.move).toBeUndefined();
});

it("keeps a genuine pending request when the active tab is tapped", async () => {
  beginMove("push");
  await act(async () => root.render(<AppLink href="/en" transition="tab">Home</AppLink>));
  await act(async () => container.querySelector("a")!.click());
  vi.advanceTimersByTime(30_000);
  expect(pendingMove()).toBe("push");
  expect(document.documentElement.dataset.move).toBe("push");
});

it.each(["/en/family", "/en?answer=1", "/es"])("retains a pending move to a different screen %s", async (href) => {
  await act(async () => root.render(<AppLink href={href} transition="push">Next</AppLink>));
  await act(async () => container.querySelector("a")!.click());
  vi.advanceTimersByTime(30_000);
  expect(pendingMove()).toBe("push");
  settleMove();
  vi.advanceTimersByTime(600);
  expect(pendingMove()).toBeNull();
});

it("leaves a cancelled link without a move", async () => {
  await act(async () => root.render(<AppLink href="/en/family" transition="push" onClick={(event) => event.preventDefault()}>Family</AppLink>));
  await act(async () => container.querySelector("a")!.click());
  expect(pendingMove()).toBeNull();
});

it.each(["en", "es"])("skips moves for programmatic navigation to the current %s screen", (locale) => {
  window.history.replaceState(null, "", `/${locale}/family`);
  startMove("back", "/family");
  expect(pendingMove()).toBeNull();
  startMove("step", "/family?answer=1");
  expect(pendingMove()).toBe("step");
});

it.each(["push", "replace"] as const)("keeps router %s available for refreshing the current screen without a move", async (method) => {
  function Refresh() {
    const router = useMoveRouter();
    return <button onClick={() => router[method]("/", "tab")}>Refresh</button>;
  }
  await act(async () => root.render(<Refresh />));
  await act(async () => container.querySelector("button")!.click());
  expect(method === "push" ? push : replace).toHaveBeenCalledExactlyOnceWith("/", {transitionTypes: ["fge-tab"]});
  expect(pendingMove()).toBeNull();
});
