// @vitest-environment jsdom
import {act} from "react";
import {createRoot, type Root} from "react-dom/client";
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {DURATION} from "@/components/ui/motion/easing";
import {UnravelReveal, type RevealLabels} from "@/components/ui/motion/unravel-reveal";

vi.mock("@/i18n/navigation", () => ({Link: "a"}));

const labels: RevealLabels = {
  ready: "Your person is ready", readyHint: "Press and hold the gift.", holding: "Keep holding", holdingHint: "Coming undone.",
  holdLonger: "Hold a little longer.", letGo: "Let go any time.", watching: "Keep watching", watchingHint: "Knitting a name.",
  tapToOpen: "Or tap here to open it", gift: "The knitted gift", progress: "Unravelling", lead: "You're giving to", onlyYou: "Only you can see this",
};

let container: HTMLDivElement;
let root: Root;
let now: number;
let frames: Map<number, FrameRequestCallback>;
let notifyResize: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({matches: false}));
  now = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  frames = new Map();
  let frame = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++frame, callback);
    return frame;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element) {
      notifyResize = () => this.callback([
        {target, contentRect: target.getBoundingClientRect()} as ResizeObserverEntry,
      ], this as unknown as ResizeObserver);
    }
    disconnect() {}
  });
  Element.prototype.animate ??= () => ({cancel() {}} as unknown as Animation);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function tick(time: number) {
  now = time;
  const pending = [...frames.values()];
  frames.clear();
  await act(async () => pending.forEach((callback) => callback(time)));
}

async function render() {
  const onRevealed = vi.fn();
  await act(async () => root.render(
    <UnravelReveal name="BETO" labels={labels} next={<button type="button">Next</button>} onRevealed={onRevealed} />,
  ));
  return {
    onRevealed,
    gift: container.querySelector<HTMLButtonElement>("button[aria-label]")!,
    tap: [...container.querySelectorAll("button")].find((button) => button.textContent === labels.tapToOpen)!,
    progress: container.querySelector('[role="progressbar"]')!,
    host: container.querySelector<HTMLDivElement>("[data-reveal]")!,
  };
}

async function tapReveal() {
  const reveal = await render();
  const svg = container.querySelector<SVGSVGElement>("svg:has(.fge-nm)")!;
  const width = Number(svg.getAttribute("width")), height = Number(svg.getAttribute("height"));
  const layout = {host: new DOMRect(50, 100, 390, 720), name: new DOMRect(90, 310, width, height)};
  vi.spyOn(reveal.host, "getBoundingClientRect").mockImplementation(() => layout.host);
  vi.spyOn(svg, "getBoundingClientRect").mockImplementation(() => layout.name);
  Object.defineProperty(svg, "viewBox", {value: {baseVal: {width}}});
  await act(async () => reveal.tap.click());
  return {...reveal, layout};
}

function yarnTip() {
  const path = container.querySelector("[data-yarn] path")!.getAttribute("d")!;
  return /^M(-?[\d.]+) (-?[\d.]+)/.exec(path)!.slice(1).map(Number);
}

describe("UnravelReveal", () => {
  it("keeps the resting yarn attached when the layout moves the gift", async () => {
    const {host, gift} = await render();
    vi.spyOn(host, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 375, 555));
    const layout = {gift: new DOMRect(77, 300, 221, 192)};
    vi.spyOn(gift, "getBoundingClientRect").mockImplementation(() => layout.gift);
    await act(async () => notifyResize());
    const before = yarnTip();
    layout.gift = new DOMRect(77, 220, 221, 192);
    await act(async () => notifyResize());
    expect(yarnTip()[0]).toBe(before[0]);
    expect(yarnTip()[1]).toBeCloseTo(before[1] - 80, 1);
  });

  it("keeps the early hold's yarn tip at the stitch being pulled", async () => {
    const {gift, progress} = await render();
    const restingTip = yarnTip();
    const cell = Number(gift.querySelector("svg")!.getAttribute("width")) / 17;
    await act(async () => gift.dispatchEvent(new KeyboardEvent("keydown", {key: " ", bubbles: true})));
    expect(yarnTip()).toEqual(restingTip);
    await tick(1016);
    await tick(1100.78125);
    const tip = yarnTip();
    expect(Number(progress.getAttribute("aria-valuenow"))).toBe(4);
    expect(tip[0]).toBeCloseTo(restingTip[0] - 12 * cell, 1);
    expect(tip[1]).toBe(restingTip[1]);
    const row = container.querySelector(".fge-kr")!;
    expect(row.children[1].getAttribute("data-gone")).toBe("true");
    expect(row.children[0].getAttribute("data-gone")).toBe("false");
  });

  it.each([
    [" ", "gift"], ["Enter", "gift"], [" ", "window"], ["Enter", "window"],
  ])("pauses a %s hold on %s blur and lets it resume", async (key, target) => {
    const {gift, tap, progress, onRevealed} = await render();
    await act(async () => {
      gift.focus();
      gift.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true}));
    });
    await tick(1016);
    await tick(1500);
    const pulled = progress.getAttribute("aria-valuenow");
    const stitches = container.querySelectorAll('.fge-ks[data-gone="true"]').length;
    expect(Number(pulled)).toBeGreaterThan(10);
    await act(async () => {
      if (target === "gift") tap.focus();
      else window.dispatchEvent(new Event("blur"));
      window.dispatchEvent(new KeyboardEvent("keyup", {key, bubbles: true}));
    });
    await tick(4500);
    expect(progress.getAttribute("aria-valuenow")).toBe(pulled);
    expect(container.querySelectorAll('.fge-ks[data-gone="true"]')).toHaveLength(stitches);
    expect(container.textContent).toContain(labels.letGo);
    expect(onRevealed).not.toHaveBeenCalled();
    await act(async () => {
      gift.focus();
      gift.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true}));
    });
    await tick(4532);
    expect(Number(progress.getAttribute("aria-valuenow"))).toBeGreaterThan(Number(pulled));
  });

  it("keeps an automatic tap reveal running across focus loss", async () => {
    const {gift, tap, host, progress, onRevealed} = await tapReveal();
    await tick(1500);
    await act(async () => {
      gift.focus();
      tap.focus();
      window.dispatchEvent(new Event("blur"));
    });
    await tick(1000 + DURATION.unravelTap);
    expect(progress.getAttribute("aria-valuenow")).toBe("100");
    await tick(10_000);
    expect(host.dataset.reveal).toBe("revealed");
    expect(onRevealed).toHaveBeenCalledOnce();
  });

  it("keeps the yarn on the same needle when knitting resizes", async () => {
    const {layout} = await tapReveal();
    await tick(1000 + DURATION.unravelTap);
    await tick(3400);
    const tip = yarnTip(), before = layout.name, origin = layout.host;
    expect(container.querySelectorAll('.fge-nm[data-on="true"]').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('.fge-nm[data-on="false"]').length).toBeGreaterThan(0);
    layout.host = new DOMRect(30, 40, 320, 720);
    layout.name = new DOMRect(60, 250, before.width / 2, before.height / 2);
    await act(async () => notifyResize());
    await tick(3400);
    const moved = yarnTip();
    const expected = [
      layout.name.left - layout.host.left + (tip[0] - (before.left - origin.left)) / 2,
      layout.name.top - layout.host.top + (tip[1] - (before.top - origin.top)) / 2,
    ];
    expected.forEach((value, axis) => expect(Math.abs(moved[axis] - value)).toBeLessThan(0.11));
  });

  it.each([false, true])("casts off and spreads pine from the last stitch (resized: %s)", async (resized) => {
    const {layout, host, onRevealed} = await tapReveal();
    await tick(1000 + DURATION.unravelTap);
    await tick(3120);
    if (resized) {
      layout.host = new DOMRect(30, 40, 320, 720);
      layout.name = new DOMRect(60, 250, layout.name.width / 2, layout.name.height / 2);
      await act(async () => notifyResize());
    }
    const pine = container.querySelector<HTMLElement>("[data-pine]")!;
    const animate = vi.spyOn(pine, "animate");
    const expected = [
      layout.name.left - layout.host.left + layout.name.width * 25.5 / 27,
      layout.name.top - layout.host.top + layout.name.height * 0.5 / 9,
    ];
    await tick(5000);
    expect(host.dataset.reveal).toBe("revealed");
    expect(container.querySelectorAll('.fge-nm[data-on="false"]')).toHaveLength(0);
    expect(onRevealed).toHaveBeenCalledOnce();
    expected.forEach((value, axis) => expect(Math.abs(yarnTip()[axis] - value)).toBeLessThan(0.11));
    expect(animate).toHaveBeenCalledWith([
      {clipPath: `circle(0px at ${Math.round(expected[0])}px ${Math.round(expected[1])}px)`},
      expect.any(Object),
    ], expect.objectContaining({duration: DURATION.groundToPine}));
    await tick(5210);
    expect(yarnTip()[0]).toBeGreaterThan(expected[0]);
    expect(onRevealed).toHaveBeenCalledOnce();
  });

  it("limits pine clipping to the spread's active duration", async () => {
    const {host, onRevealed} = await tapReveal();
    const pine = container.querySelector<HTMLElement>("[data-pine]")!;
    const animate = vi.spyOn(pine, "animate");
    await tick(1000 + DURATION.unravelTap);
    await tick(5000);
    const [keyframes, options] = animate.mock.calls[0] as [Keyframe[], KeyframeAnimationOptions];
    expect(keyframes.every((keyframe) => typeof keyframe.clipPath === "string")).toBe(true);
    expect(options.duration).toBe(DURATION.groundToPine);
    const fillsAfterEnd = options.fill === "forwards" || options.fill === "both";
    expect(fillsAfterEnd).toBe(false);
    expect(pine.style.opacity).toBe("1");
    expect(pine.style.clipPath).toBe("");
    host.style.height = "1600px";
    await act(async () => notifyResize());
    expect(pine.style.opacity).toBe("1");
    expect(onRevealed).toHaveBeenCalledOnce();
  });

  it("opens reduced-motion reveals with opaque, unclipped pine immediately", async () => {
    vi.stubGlobal("matchMedia", () => ({matches: true}));
    const {tap, host, onRevealed} = await render();
    const pine = container.querySelector<HTMLElement>("[data-pine]")!;
    const animate = vi.spyOn(pine, "animate");
    await act(async () => tap.click());
    expect(host.dataset.reveal).toBe("revealed");
    expect(pine.style.opacity).toBe("1");
    expect(pine.style.clipPath).toBe("");
    expect(animate).not.toHaveBeenCalled();
    expect(onRevealed).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
  });
});
