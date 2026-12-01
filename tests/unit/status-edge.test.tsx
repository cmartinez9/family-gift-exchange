// @vitest-environment jsdom
import {act} from "react";
import {createRoot, type Root} from "react-dom/client";
import {afterEach, beforeEach, expect, it, vi} from "vitest";

vi.mock("@/i18n/navigation", () => ({useRouter: () => ({refresh: vi.fn()})}));

const {StatusEdge} = await import("../../src/components/ui/app-chrome");

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function scrollTo(y: number) {
  await act(async () => {
    vi.stubGlobal("scrollY", y);
    window.dispatchEvent(new Event("scroll"));
  });
}

it("marks the status bar's ground as scrolled only once the page has scrolled", async () => {
  vi.stubGlobal("scrollY", 0);
  await act(async () => root.render(<StatusEdge />));
  const edge = container.querySelector(".fge-status-edge")!;
  expect(edge.getAttribute("aria-hidden")).toBe("true");
  // at rest the fade under the status bar is off, so the first row keeps its crisp edge
  expect(edge.hasAttribute("data-scrolled")).toBe(false);
  await scrollTo(40);
  expect(edge.hasAttribute("data-scrolled")).toBe(true);
  await scrollTo(0);
  expect(edge.hasAttribute("data-scrolled")).toBe(false);
});

it("starts scrolled when the page opens partway down", async () => {
  vi.stubGlobal("scrollY", 300);
  await act(async () => root.render(<StatusEdge />));
  expect(container.querySelector(".fge-status-edge")!.hasAttribute("data-scrolled")).toBe(true);
});

it("tracks an element's scrolling independently of the page", async () => {
  vi.stubGlobal("scrollY", 300);
  const scrollRef = {current: document.createElement("div")};
  await act(async () => root.render(<StatusEdge scrollRef={scrollRef} />));
  const edge = container.querySelector(".fge-status-edge")!;
  expect(edge.hasAttribute("data-scrolled")).toBe(false);
  await act(async () => {
    scrollRef.current.scrollTop = 40;
    scrollRef.current.dispatchEvent(new Event("scroll"));
  });
  expect(edge.hasAttribute("data-scrolled")).toBe(true);
  await scrollTo(0);
  expect(edge.hasAttribute("data-scrolled")).toBe(true);
  await act(async () => {
    scrollRef.current.scrollTop = 0;
    scrollRef.current.dispatchEvent(new Event("scroll"));
  });
  expect(edge.hasAttribute("data-scrolled")).toBe(false);
});

it("starts scrolled when its element opens partway down", async () => {
  vi.stubGlobal("scrollY", 0);
  const scrollRef = {current: document.createElement("div")};
  scrollRef.current.scrollTop = 300;
  await act(async () => root.render(<StatusEdge scrollRef={scrollRef} />));
  expect(container.querySelector(".fge-status-edge")!.hasAttribute("data-scrolled")).toBe(true);
});
