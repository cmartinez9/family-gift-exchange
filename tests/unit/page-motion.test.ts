// @vitest-environment jsdom
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {dirname, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {compile} from "tailwindcss";
import {afterEach, beforeAll, beforeEach, expect, it, vi} from "vitest";
import {beginMove, goBack, holdArrivals, listenForMoves, openFrom, pendingMove, settleMove, swipeBack} from "@/components/ui/motion/page-motion";

const html = document.documentElement;
const testDirectory = dirname(fileURLToPath(import.meta.url));
let styles: string;

beforeAll(async () => {
  const path = resolve(testDirectory, "../../src/styles/tokens.css");
  const require = createRequire(import.meta.url);
  const compiler = await compile(readFileSync(path, "utf8"), {
    base: dirname(path),
    loadStylesheet: async (id, base) => {
      const path = id === "tailwindcss" ? require.resolve("tailwindcss/index.css") : resolve(base, id);
      return {path, base: dirname(path), content: readFileSync(path, "utf8")};
    },
  });
  styles = compiler.build([]);
});

function at(path: string) {
  window.history.replaceState(null, "", path);
}

/** A screen column the width of a 402px phone, with the pass on it. */
function screen(passTop: number) {
  document.body.innerHTML = `<main><div class="fge-arrive"><a data-pass href="/en/exchanges/x">Juniper</a></div><svg class="fge-knit"><path class="fge-st"></path></svg></main>`;
  const main = document.querySelector("main")!;
  const pass = document.querySelector<HTMLElement>("[data-pass]")!;
  main.getBoundingClientRect = () => new DOMRect(0, 0, 402, 1400);
  pass.getBoundingClientRect = () => new DOMRect(20, passTop, 362, 160);
  Object.defineProperty(pass, "offsetWidth", {value: 362, configurable: true});
  Object.defineProperty(pass, "offsetHeight", {value: 160, configurable: true});
  return pass;
}

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  Object.defineProperty(window, "innerHeight", {value: 874, configurable: true});
  const style = document.createElement("style");
  style.textContent = styles;
  document.head.append(style);
});

afterEach(() => {
  settleMove();
  vi.runAllTimers();
  vi.useRealTimers();
  document.body.innerHTML = "";
  document.head.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("writes the move on the page until the arriving screen has played it", () => {
  vi.stubGlobal("CSS", {supports: () => true});
  const active = vi.spyOn(html, "matches").mockReturnValue(true);
  beginMove("push");
  expect(html.dataset.move).toBe("push");
  expect(pendingMove()).toBe("push");
  settleMove();
  vi.advanceTimersByTime(1000);
  expect(html.dataset.move).toBe("push");
  active.mockReturnValue(false);
  vi.advanceTimersToNextFrame();
  expect(html.dataset.move).toBeUndefined();
  expect(pendingMove()).toBeNull();
});

it("keeps a slow form's move until its destination arrives and plays", () => {
  beginMove("back");
  vi.advanceTimersByTime(30_000);
  expect(html.dataset.move).toBe("back");
  expect(pendingMove()).toBe("back");
  screen(330);
  holdArrivals(document.querySelector("main"));
  expect(getComputedStyle(document.querySelector("[data-pass]")!).animation).toBe("none");
  settleMove();
  vi.advanceTimersByTime(600);
  expect(html.dataset.move).toBeUndefined();
});

it("does not let a completed move clear a newer request", () => {
  vi.stubGlobal("CSS", {supports: () => true});
  const active = vi.spyOn(html, "matches").mockReturnValue(true);
  beginMove("push");
  settleMove();
  beginMove("back");
  active.mockReturnValue(false);
  vi.advanceTimersByTime(30_000);
  expect(pendingMove()).toBe("back");
  expect(html.dataset.move).toBe("back");
});

it("opens the pass into your person's page and closes it back into the pass", () => {
  at("/en");
  openFrom(screen(330), "/exchanges/x");
  expect(html.dataset.move).toBe("open");
  expect(html.style.getPropertyValue("--move-dy")).toBe("330px");
  expect(html.style.getPropertyValue("--move-left")).toBe("20px");
  expect(html.style.getPropertyValue("--move-right")).toBe("20px");
  expect(html.style.getPropertyValue("--move-height")).toBe("160px");

  // on your person's page, back to Home closes into the pass; back anywhere else is the mirror of push
  at("/en/exchanges/x");
  document.body.innerHTML = "<main></main>";
  goBack("/");
  expect(html.dataset.move).toBe("back");
  at("/en");
  screen(350);
  holdArrivals(document.querySelector("main"));
  expect(html.dataset.move).toBe("close");
  expect(html.style.getPropertyValue("--move-dy")).toBe("350px");
  expect(html.style.getPropertyValue("--move-height")).toBe("160px");
  goBack("/lists");
  expect(html.dataset.move).toBe("back");
  expect(html.style.getPropertyValue("--move-dy")).toBe("");
});

it("slides instead when the card would not be on screen to close into", () => {
  at("/en/lists");
  openFrom(screen(330), "/exchanges/x");
  at("/en/exchanges/x");
  goBack("/lists");
  at("/en/lists");
  screen(800);
  holdArrivals(document.querySelector("main"));
  expect(html.dataset.move).toBe("back");
});

it.each([0, 20, 70])("closes a page scrolled by %ipx into the destination pass", (scroll) => {
  at("/en");
  openFrom(screen(330), "/exchanges/x");
  at("/en/exchanges/x");
  screen(0);
  const departing = document.querySelector("main")!;
  departing.getBoundingClientRect = () => new DOMRect(0, -scroll, 402, 1400);
  goBack("/");
  at("/en");
  const pass = screen(350);
  holdArrivals(document.querySelector("main"));
  expect(pendingMove()).toBe("close");
  const displacement = parseFloat(html.style.getPropertyValue("--move-dy"));
  expect(departing.getBoundingClientRect().top + displacement).toBe(pass.getBoundingClientRect().top);
  expect(html.style.getPropertyValue("--move-height")).toBe("160px");
});

it("slides back when a refreshed destination no longer has the pass", () => {
  at("/en");
  openFrom(screen(330), "/exchanges/x");
  at("/en/exchanges/x");
  document.body.innerHTML = "<main></main>";
  goBack("/");
  at("/en");
  document.body.innerHTML = `<main><div class="fge-arrive"><div>Season changed</div></div></main>`;
  holdArrivals(document.querySelector("main"));
  expect(html.dataset.move).toBe("back");
  expect(html.style.getPropertyValue("--move-height")).toBe("");
});

it("does not close into a pass for another exchange", () => {
  at("/en");
  openFrom(screen(330), "/exchanges/x");
  at("/en/exchanges/x");
  goBack("/");
  at("/en");
  screen(330).setAttribute("href", "/en/exchanges/y");
  holdArrivals(document.querySelector("main"));
  expect(html.dataset.move).toBe("back");
});

it("does not use a person-page opening for an Answer screen reached by push", () => {
  at("/en");
  openFrom(screen(330), "/exchanges/x");
  at("/en/exchanges/x?answer=1");
  beginMove("push");
  screen(0);
  goBack("/");
  at("/en");
  screen(330);
  holdArrivals(document.querySelector("main"));
  expect(pendingMove()).toBe("back");
});

it("matches meaningful query values while ignoring transient notices", () => {
  at("/en?done=1");
  openFrom(screen(330), "/exchanges/x?answer=1&fixed=1");
  at("/en/exchanges/x?answer=1&check=1");
  screen(0);
  goBack("/?reported=1");
  at("/en");
  screen(330).setAttribute("href", "/en/exchanges/x?answer=1&done=1");
  holdArrivals(document.querySelector("main"));
  expect(pendingMove()).toBe("close");
});

it("requires the destination pass to match the opened query screen", () => {
  at("/en");
  openFrom(screen(330), "/exchanges/x?answer=1");
  at("/en/exchanges/x?answer=1");
  screen(0);
  goBack("/");
  at("/en");
  screen(330);
  holdArrivals(document.querySelector("main"));
  expect(pendingMove()).toBe("back");
});

it("consumes a closing record so a later pushed visit slides back", () => {
  at("/en");
  openFrom(screen(330), "/exchanges/x");
  at("/en/exchanges/x");
  screen(0);
  goBack("/");
  at("/en");
  screen(330);
  holdArrivals(document.querySelector("main"));
  expect(pendingMove()).toBe("close");
  settleMove();
  vi.advanceTimersByTime(600);

  at("/en/exchanges/x");
  beginMove("push");
  screen(0);
  goBack("/");
  at("/en");
  screen(330);
  holdArrivals(document.querySelector("main"));
  expect(pendingMove()).toBe("back");
});

it("carries a back swipe on from where the finger let go", () => {
  swipeBack(201, 402);
  expect(html.dataset.move).toBe("swipe");
  expect(html.style.getPropertyValue("--move-x")).toBe("201px");
  expect(html.style.getPropertyValue("--move-dim")).toBe("0.9");
  expect(html.style.getPropertyValue("--move-ms")).toBe("180ms");
});

it("keeps the cards and stitched words of a screen that arrives by a move where they are", () => {
  screen(330);
  const pass = document.querySelector<HTMLElement>("[data-pass]")!;
  const stitch = document.querySelector<SVGElement>(".fge-st")!;
  holdArrivals(document.querySelector("main"));
  expect(getComputedStyle(pass).animation).toContain("fge-arrive");
  expect(getComputedStyle(stitch).animation).not.toBe("none");
  beginMove("push");
  holdArrivals(document.querySelector("main"));
  expect(getComputedStyle(pass).animation).toBe("none");
  expect(getComputedStyle(stitch).animation).toBe("none");
});

it("holds initial entrances during fallback navigation without creating a pending move", () => {
  screen(330);
  const card = document.querySelector<HTMLElement>("[data-pass]")!;
  const stitch = document.querySelector<SVGElement>(".fge-st")!;
  let active = false;
  vi.stubGlobal("CSS", {supports: () => true});
  const matches = vi.spyOn(html, "matches").mockImplementation(() => active);
  holdArrivals(document.querySelector("main"));
  expect(card.dataset.arrived).toBeUndefined();
  active = true;
  holdArrivals(document.querySelector("main"));
  matches.mockRestore();
  expect(pendingMove()).toBeNull();
  expect(getComputedStyle(card).animation).toBe("none");
  expect(getComputedStyle(stitch).animation).toBe("none");
  const later = document.createElement("div");
  card.parentElement!.append(later);
  expect(getComputedStyle(later).animation).toContain("fge-arrive");
});

it("lets replacement cards and stitches animate in an already arrived screen", () => {
  screen(330);
  beginMove("push");
  holdArrivals(document.querySelector("main"));
  const next = document.createElement("div");
  next.textContent = "Next question";
  document.querySelector("[data-pass]")!.replaceWith(next);
  const stitch = document.createElementNS("http://www.w3.org/2000/svg", "path");
  stitch.classList.add("fge-st");
  document.querySelector(".fge-knit")!.append(stitch);
  expect(getComputedStyle(next).animation).toContain("fge-arrive");
  expect(getComputedStyle(stitch).animation).not.toBe("none");
});

it("leaves the browser's own back and forward still, and moves a form's answer the way it says", () => {
  listenForMoves();
  window.dispatchEvent(new PopStateEvent("popstate"));
  expect(html.dataset.move).toBe("none");
  document.body.innerHTML = `<form data-move="step"></form><form></form>`;
  const [step, plain] = document.querySelectorAll("form");
  step.dispatchEvent(new Event("submit", {bubbles: true, cancelable: true}));
  expect(html.dataset.move).toBe("step");
  plain.dispatchEvent(new Event("submit", {bubbles: true, cancelable: true}));
  expect(html.dataset.move).toBe("step");
  settleMove();
  plain.dispatchEvent(new Event("submit", {bubbles: true, cancelable: true}));
  expect(pendingMove()).toBeNull();
});
