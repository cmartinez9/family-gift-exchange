// @vitest-environment jsdom
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import {beginMove, goBack, holdArrivals, listenForMoves, openFrom, pendingMove, settleMove, swipeBack} from "@/components/ui/motion/page-motion";

const html = document.documentElement;

function at(path: string) {
  window.history.replaceState(null, "", path);
}

/** A screen column the width of a 402px phone, with the pass on it. */
function screen(passTop: number) {
  document.body.innerHTML = `<main><div class="fge-arrive"><a data-pass>Juniper</a></div><svg class="fge-knit"></svg></main>`;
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
});

afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

it("writes the move on the page until the arriving screen has played it", () => {
  beginMove("push");
  expect(html.dataset.move).toBe("push");
  expect(pendingMove()).toBe("push");
  settleMove();
  vi.advanceTimersByTime(300);
  expect(html.dataset.move).toBe("push");
  vi.advanceTimersByTime(300);
  expect(html.dataset.move).toBeUndefined();
  expect(pendingMove()).toBeNull();
});

it("forgets a move nobody arrived for", () => {
  beginMove("step");
  vi.advanceTimersByTime(10_001);
  expect(html.dataset.move).toBeUndefined();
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
  screen(0);
  goBack("/");
  expect(html.dataset.move).toBe("close");
  expect(html.style.getPropertyValue("--move-dy")).toBe("330px");
  goBack("/lists");
  expect(html.dataset.move).toBe("back");
  expect(html.style.getPropertyValue("--move-dy")).toBe("");
});

it("slides instead when the card would not be on screen to close into", () => {
  at("/en/lists");
  openFrom(screen(800), "/exchanges/x");
  at("/en/exchanges/x");
  goBack("/lists");
  expect(html.dataset.move).toBe("back");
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
  holdArrivals(document.querySelector("main"));
  expect(document.querySelector<HTMLElement>(".fge-arrive")!.dataset.arrived).toBeUndefined();
  beginMove("push");
  holdArrivals(document.querySelector("main"));
  expect(document.querySelector<HTMLElement>(".fge-arrive")!.dataset.arrived).toBe("");
  expect(document.querySelector<SVGElement>(".fge-knit")!.dataset.arrived).toBe("");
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
  expect(html.dataset.move).toBe("fade");
});
