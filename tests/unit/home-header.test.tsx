// @vitest-environment jsdom
import {act} from "react";
import {createRoot, type Root} from "react-dom/client";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import {HomeHeader} from "../../src/app/[locale]/_home/home-header";

let container: HTMLDivElement;
let root: Root;
let headerHeight: number;
let notifyResize: () => void;
const disconnect = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("innerHeight", 844);
  headerHeight = 180;
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => headerHeight);
  disconnect.mockClear();
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { notifyResize = callback; }
    observe() {}
    disconnect = disconnect;
  });
  document.body.style.paddingTop = "24px";
  document.body.style.paddingBottom = "114px";
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.style.removeProperty("padding-top");
  document.body.style.removeProperty("padding-bottom");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(<HomeHeader>Friday, Dec 25 · Martinez Home</HomeHeader>));
  return container.querySelector<HTMLDivElement>("[data-home-header]")!;
}

it("measures before the first observer notification and shares a fitting header's height", async () => {
  const header = await render();
  expect(header.style.position).toBe("");
  expect(document.documentElement.style.getPropertyValue("--home-header-height")).toBe("180px");
});

it("lets a tall header scroll away on a short portrait viewport", async () => {
  vi.stubGlobal("innerHeight", 480);
  headerHeight = 320;
  const header = await render();
  expect(header.style.position).toBe("static");
  expect(document.documentElement.style.getPropertyValue("--home-header-height")).toBe("");
});

it("keeps the normal header sticky on a small Safari viewport", async () => {
  vi.stubGlobal("innerHeight", 548);
  document.body.style.paddingTop = "0px";
  // the tab bar's 98px and its 28px soft edge, which cards still show through as they pass
  document.body.style.paddingBottom = "126px";
  document.documentElement.style.setProperty("--space-tab-bar-fade", "28px");
  headerHeight = 216;
  try {
    const header = await render();
    expect(header.style.position).toBe("");
    expect(document.documentElement.style.getPropertyValue("--home-header-height")).toBe("216px");
  } finally {
    document.documentElement.style.removeProperty("--space-tab-bar-fade");
  }
});

it("reserves at least 40 percent for cards after tab clearance and both safe areas", async () => {
  vi.stubGlobal("innerHeight", 800);
  headerHeight = 342;
  const header = await render();
  expect(header.style.position).toBe("");
  expect(document.documentElement.style.getPropertyValue("--home-header-height")).toBe("342px");
  headerHeight = 343;
  await act(async () => notifyResize());
  expect(header.style.position).toBe("static");
  expect(document.documentElement.style.getPropertyValue("--home-header-height")).toBe("");
});

it("restores sticky styling and scroll clearance after header content shrinks", async () => {
  const header = await render();
  headerHeight = 400;
  await act(async () => notifyResize());
  expect(header.style.position).toBe("static");
  expect(document.documentElement.style.getPropertyValue("--home-header-height")).toBe("");
  headerHeight = 180;
  await act(async () => notifyResize());
  expect(header.style.position).toBe("");
  expect(document.documentElement.style.getPropertyValue("--home-header-height")).toBe("180px");
});

it("reevaluates viewport changes even when the header height stays the same", async () => {
  const header = await render();
  vi.stubGlobal("innerHeight", 480);
  await act(async () => window.dispatchEvent(new Event("resize")));
  expect(header.style.position).toBe("static");
  expect(document.documentElement.style.getPropertyValue("--home-header-height")).toBe("");
  vi.stubGlobal("innerHeight", 844);
  await act(async () => window.dispatchEvent(new Event("resize")));
  expect(header.style.position).toBe("");
  expect(document.documentElement.style.getPropertyValue("--home-header-height")).toBe("180px");
});

it("removes measurements and stops responding to window resize after unmounting", async () => {
  await render();
  await act(async () => root.render(null));
  expect(disconnect).toHaveBeenCalledOnce();
  expect(document.documentElement.style.getPropertyValue("--home-header-height")).toBe("");
  await act(async () => window.dispatchEvent(new Event("resize")));
  expect(document.documentElement.style.getPropertyValue("--home-header-height")).toBe("");
});
