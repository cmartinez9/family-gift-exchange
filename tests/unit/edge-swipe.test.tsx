// @vitest-environment jsdom
import {act} from "react";
import {createRoot, type Root} from "react-dom/client";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import {markTrail, resetTrail} from "@/components/ui/back-trail";
import {EdgeSwipeBack} from "@/components/ui/motion/edge-swipe";
import {settleMove} from "@/components/ui/motion/page-motion";

const {router} = vi.hoisted(() => ({router: {push: vi.fn(), prefetch: vi.fn()}}));
vi.mock("@/i18n/navigation", () => ({useRouter: () => router}));

let container: HTMLDivElement;
let root: Root;
const list = "/lists/person";
const item = `${list}/items/new`;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.matchMedia = vi.fn().mockReturnValue({matches: false});
  Element.prototype.animate = vi.fn().mockReturnValue({cancel() {}});
  resetTrail();
  router.push.mockReset();
  router.prefetch.mockReset();
  markTrail("person", "tab", list, "My list");
  markTrail("person", "push", `${item}?kind=link`, "Paste a link");
  markTrail("person", "push", `${item}?kind=note`);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  resetTrail();
  settleMove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function show(kind: "note" | "link") {
  window.history.replaceState(null, "", `/en${item}?kind=${kind}`);
  await act(async () => root.render(
    <EdgeSwipeBack href={list}>
      <h1>{kind === "note" ? "Write it in yourself" : "Paste a link"}</h1>
      <input aria-label="Gift" />
    </EdgeSwipeBack>,
  ));
}

it.each([false, true])("resets a completed swipe when its query-only return commits (reduced motion: %s)", async (reduced) => {
  vi.mocked(window.matchMedia).mockReturnValue({matches: reduced} as MediaQueryList);
  await show("note");
  const page = container.querySelector<HTMLDivElement>("[data-edge-swipe]")!;
  const shade = page.previousElementSibling as HTMLDivElement;
  page.setPointerCapture = vi.fn();
  Object.defineProperty(page, "offsetWidth", {value: 390});
  const pointer = (type: string, clientX: number) => page.dispatchEvent(new PointerEvent(type, {
    pointerId: 1, button: 0, clientX, clientY: 100, bubbles: true,
  }));

  pointer("pointerdown", 10);
  pointer("pointermove", 190);
  expect(page.style.transform).toBe("translateX(180px)");
  expect(shade.style.display).toBe("block");
  pointer("pointerup", 190);
  expect(router.push).toHaveBeenCalledExactlyOnceWith(`${item}?kind=link`);
  expect(shade.style.display).toBe("none");

  await show("note");
  expect(page.style.transform).toBe("translateX(180px)");
  await show("link");
  expect(container.querySelector("[data-edge-swipe]")).toBe(page);
  expect(container.querySelector("h1")?.textContent).toBe("Paste a link");
  expect(page.style.transform).toBe("");
  expect(shade.style.display).toBe("none");
  expect(shade.style.transform).toBe("");
  expect(shade.style.filter).toBe("");
  expect(Element.prototype.animate).not.toHaveBeenCalled();
});
