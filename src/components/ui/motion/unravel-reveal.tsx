"use client";

import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode} from "react";
import {TextButton} from "../button";
import {OnlyYou} from "../card";
import {FairIsleBand} from "../knit/knit-svg";
import {Snowflake} from "../knit/knit-motif";
import {MOTIFS, leafPair, stitchHeight, textBitmap, canStitch, round2, yarnPaint} from "../knit/knit";
import {STITCH_CELL} from "../knit/stitched-text";
import {DURATION, EASE} from "./easing";
import {haptic} from "./haptic";
import {prefersReducedMotion} from "./reduced-motion";

export type RevealLabels = {
  /** "Your person is ready" */
  ready: string;
  /** "Press and hold the gift to pull the yarn." */
  readyHint: string;
  /** "Keep holding" */
  holding: string;
  /** "The gift is coming undone, row by row." */
  holdingHint: string;
  /** "Hold a little longer." */
  holdLonger: string;
  /** "Let go any time. Hold to keep pulling." */
  letGo: string;
  /** "Keep watching" */
  watching: string;
  /** "The yarn is knitting a name." */
  watchingHint: string;
  /** "Or tap here to open it" */
  tapToOpen: string;
  /** The gift's label: "The knitted gift. Press and hold to pull the yarn, or use the link above it." */
  gift: string;
  /** "Unravelling" — names the progress for screen readers. */
  progress: string;
  /** "You're giving to" */
  lead: string;
  /** "Only you can see this" */
  onlyYou: string;
};

// the gift: 17 by 16 cells of 13px
const GC = 13, GCH = stitchHeight(GC), GW = 17 * GC, GH = MOTIFS.gift.length * GCH;
const ROWS = MOTIFS.gift.length, COLS = MOTIFS.gift[0].length;
const GIFT_TOP = 253, YARN_ENTRY_Y = 205;
/** The share of a row's pull the yarn end spends crossing it; in the rest it turns down to the next row. */
const ACROSS = 0.86;
const TAIL = {c1: [46.5, -4], c2: [54.5, -30], end: [38.5, -41]} as const;
/** The yarn's crinkle: unravelled yarn keeps the kinks of the stitches it was. */
const CRIMP = {amplitude: 1.1, wavelength: 11, flow: 0.22};
const TAU = Math.PI * 2;
/** The yarn end's glide from the last row of the gift to the first stitch of the name. */
const GLIDE = 320;

type Phase = "ready" | "holding" | "short" | "paused" | "watching" | "revealed";
type Point = [number, number];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => x * x * (3 - 2 * x);
const easeInOut = (x: number) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2);
const easeOut = (x: number) => 1 - (1 - x) ** 3;
/** The tap's pull: it gathers speed, runs evenly and eases off, so the yarn end never outruns the eye. */
const RAMP = 0.2;
const rampedPull = (x: number) => {
  const peak = 1 / (1 - RAMP), t = clamp01(x);
  if (t < RAMP) return (peak * t * t) / (2 * RAMP);
  if (t > 1 - RAMP) return 1 - (peak * (1 - t) ** 2) / (2 * RAMP);
  return peak * (t - RAMP / 2);
};
const r1 = (n: number) => Math.round(n * 10) / 10;

/** Rows come undone in the reverse of how they were knitted: the top row first, starting at the loose end on the right. */
const fromRight = (row: number) => row % 2 === 0;
const columnX = (column: number) => column * GC + GC / 2;
const rowY = (row: number) => row * GCH + GCH / 2;

/** Where the yarn end sits, gift-relative, after `u` rows of pulling: it runs along a row, then turns down to the next. */
function endAt(u: number): Point {
  const capped = Math.min(u, ROWS - 1 + ACROSS);
  const row = Math.min(ROWS - 1, Math.floor(capped)), f = capped - row;
  const start = fromRight(row) ? COLS - 1 : 0;
  const across = Math.min(1, f / ACROSS), turn = smooth(clamp01((f - ACROSS) / (1 - ACROSS)));
  const outward = fromRight(row) ? -1 : 1;
  return [columnX(lerp(start, COLS - 1 - start, across)) + Math.sin(turn * Math.PI) * 5 * outward, rowY(row) + turn * GCH];
}

/** A stitch comes out when the yarn end reaches it. */
function stitchAt(row: number, column: number) {
  const along = fromRight(row) ? (COLS - 1 - column) / (COLS - 1) : column / (COLS - 1);
  return (row + along * ACROSS) / ROWS;
}

const cubic = (p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point => {
  const m = 1 - t;
  return [m * m * m * p0[0] + 3 * m * m * t * p1[0] + 3 * m * t * t * p2[0] + t * t * t * p3[0],
    m * m * m * p0[1] + 3 * m * m * t * p1[1] + 3 * m * t * t * p2[1] + t * t * t * p3[1]];
};

/** The strand from its end to where it leaves the screen, sampled and crinkled along its length; the crinkle travels as the yarn moves. */
function strandPath(p0: Point, p1: Point, p2: Point, p3: Point, crimp: number, phase: number): string {
  // a sample every 2.5px or so keeps the crinkle round
  const reach = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) + Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) + Math.hypot(p3[0] - p2[0], p3[1] - p2[1]);
  const samples = Math.min(220, Math.max(24, Math.ceil(reach / 2.5))), points: Point[] = [];
  let length = 0, previous = p0;
  for (let index = 0; index <= samples; index++) {
    const t = index / samples, point = cubic(p0, p1, p2, p3, t);
    const ahead = cubic(p0, p1, p2, p3, Math.min(1, t + 0.01)), behind = cubic(p0, p1, p2, p3, Math.max(0, t - 0.01));
    const dx = ahead[0] - behind[0], dy = ahead[1] - behind[1], norm = Math.hypot(dx, dy) || 1;
    length += Math.hypot(point[0] - previous[0], point[1] - previous[1]);
    previous = point;
    // the very end stays where it is held
    // two crinkles that never line up, so it reads as kinked yarn rather than a wave
    const along = length + phase;
    const offset = crimp * Math.min(1, length / 6)
      * (0.62 * Math.sin((along / CRIMP.wavelength) * TAU) + 0.38 * Math.sin((along / (CRIMP.wavelength * 1.73)) * TAU + 1.3));
    points.push([point[0] - (dy / norm) * offset, point[1] + (dx / norm) * offset]);
  }
  let d = `M${r1(points[0][0])} ${r1(points[0][1])}`;
  for (let index = 1; index < samples; index++) {
    const [x, y] = points[index], [nx, ny] = points[index + 1];
    d += `Q${r1(x)} ${r1(y)} ${r1((x + nx) / 2)} ${r1((y + ny) / 2)}`;
  }
  return `${d}L${r1(points[samples][0])} ${r1(points[samples][1])}`;
}

/**
 * Reveal choreography and input behavior: design/DESIGN.md#motion.
 */
export function UnravelReveal({name: given, labels, next, onStart, onRevealed, titleAs: Title = "h1", fit = false}: {
  /**
   * The name to knit. A name the stitched alphabet cannot draw yet is shown in bold type.
   * `null` while the name is still on its way (it is fetched when the hold starts): the gift unravels as
   * usual and the name knits in as soon as it arrives.
   */
  name: string | null;
  labels: RevealLabels;
  /** What comes after: the main button on the ground, and a line under it. */
  next: ReactNode;
  /** The reveal owns the screen once you start: fade the step bar away here. */
  onStart?: () => void;
  onRevealed?: () => void;
  /** The heading's level; the reveal is normally the whole screen. */
  titleAs?: "h1" | "h2" | "h3" | "h4";
  /**
   * Fill the screen's remaining height, down to the shortest phone it fits, rather than the prototype's
   * 720px: on a screen of its own the reveal is one screen, with nothing below it.
   */
  fit?: boolean;
}) {
  const name = given ?? "";
  const [phase, setPhase] = useState<Phase>("ready");
  const [announce, setAnnounce] = useState("");
  const stage = useRef<HTMLDivElement>(null);
  const gift = useRef<HTMLButtonElement>(null);
  const giftSvg = useRef<SVGSVGElement>(null);
  const yarn = useRef<SVGPathElement>(null);
  const ply = useRef<SVGPathElement>(null);
  const ring = useRef<SVGCircleElement>(null);
  const progress = useRef<HTMLSpanElement>(null);
  const nameSvg = useRef<SVGSVGElement>(null);
  const state = useRef({
    p: 0, rows: 0, held: false, opened: false, done: false, waiting: null as "knit" | "open" | null,
    /** stage width, kept by a resize observer so frames never read layout */
    width: 0, giftTop: GIFT_TOP,
    /** the pull: when it started, the tap's run, the strand's tension and the gift's tug */
    pullStart: 0, tap: null as {from: number; start: number} | null, tension: 0, tug: 0, tugVelocity: 0, crimpPhase: 0,
    /** the name: where its stitches sit on the stage, and how far the needle has gone */
    knit: null as {start: number; from: Point; stitches: SVGPathElement[]; at: Point[]; shown: number} | null,
    end: [0, 0] as Point, cut: 0, cutFrom: [0, 0] as Point, last: 0, running: false, stitchCursor: 0,
  });
  const frames = useRef({loop: 0});
  const timers = useRef<number[]>([]);
  const callbacks = useRef({onStart, onRevealed});
  useEffect(() => {
    callbacks.current = {onStart, onRevealed};
  });

  const stitched = canStitch(name);
  const cell = STITCH_CELL.revealedName, ch = stitchHeight(cell);
  const {bitmap, nameStitches} = useMemo(() => {
    const chart = stitched ? textBitmap(name) : [];
    const order: Array<{d: string; cx: number; cy: number}> = [];
    for (let row = chart.length - 1, pass = 0; row >= 0; row--, pass++) {
      const columns = [...chart[row]].map((character, column) => [character, column] as const).filter(([character]) => character === "#");
      if (pass % 2) columns.reverse();
      for (const [, column] of columns) {
        order.push({d: leafPair(column * cell, row * ch, cell, ch), cx: column * cell + cell / 2, cy: row * ch + ch / 2});
      }
    }
    return {bitmap: chart, nameStitches: order};
  }, [name, stitched, cell, ch]);
  const nameWidth = round2((bitmap[0]?.length ?? 0) * cell), nameHeight = round2(bitmap.length * ch);
  // the name may arrive while a hold or a tap is already running: those read the latest one
  const latest = useRef({given, nameStitches});
  useLayoutEffect(() => {
    latest.current = {given, nameStitches};
  });

  // the gift's stitches, in the order the yarn end reaches them
  const {giftRows, giftOrder} = useMemo(() => {
    const rows = MOTIFS.gift.map((row, rowIndex) => [...row].flatMap((character, column) => character === "#" || character === "o" ? [{
      d: leafPair(column * GC, rowIndex * GCH, GC, GCH), gold: character === "o", at: stitchAt(rowIndex, column),
      // pulled toward where the yarn end is going, and up into the strand
      pull: fromRight(rowIndex) ? -1 : 1,
    }] : []));
    const order = rows.flatMap((row, rowIndex) => row.map((stitch, index) => ({row: rowIndex, index, at: stitch.at}))).sort((a, b) => a.at - b.at);
    return {giftRows: rows, giftOrder: order};
  }, []);

  const q = useCallback(<T extends Element>(selector: string) => stage.current?.querySelector<T>(selector) ?? null, []);
  const qa = useCallback(<T extends Element>(selector: string) => [...(stage.current?.querySelectorAll<T>(selector) ?? [])], []);

  const giftLeft = useCallback(() => {
    const s = state.current;
    if (!s.width) s.width = stage.current?.offsetWidth || 390;
    return (s.width - GW) / 2;
  }, []);

  /** Pulls every stitch the yarn end has reached; only the stitches that change are touched. */
  const pullStitches = useCallback(() => {
    const s = state.current;
    const host = stage.current;
    if (!host) return;
    const rows = host.querySelectorAll<SVGGElement>(".fge-kr");
    while (s.stitchCursor < giftOrder.length && giftOrder[s.stitchCursor].at <= s.p + 1e-6) {
      const {row, index} = giftOrder[s.stitchCursor++];
      rows[row]?.children[index]?.setAttribute("data-gone", "true");
    }
    const done = s.p >= 1 ? ROWS : Math.min(ROWS, Math.floor(s.p * ROWS + 1e-6 - ACROSS) + 1);
    for (let row = s.rows; row < done; row++) rows[row]?.setAttribute("data-gone", "true");
    if (done > s.rows) {
      s.rows = done;
      haptic("tick");
    }
  }, [giftOrder]);

  const setProgress = useCallback((value: number) => {
    const s = state.current;
    const before = Math.floor(s.p * 100);
    s.p = Math.max(s.p, Math.min(1, value));
    pullStitches();
    const now = Math.floor(s.p * 100);
    if (now !== before) progress.current?.setAttribute("aria-valuenow", String(now));
  }, [pullStitches]);

  // one frame of the yarn: the strand, the ring and the gift's tug
  const drawYarn = useCallback((time: number, dt: number) => {
    const s = state.current, path = yarn.current;
    if (!path) return;
    const left = giftLeft(), right = left + GW, width = s.width;
    const pulling = s.held || Boolean(s.tap) || Boolean(s.knit);
    // a taut strand straightens and sways less; a slack one sags and swings
    s.tension += ((pulling ? 1 : 0) - s.tension) * (1 - Math.exp(-dt / 140));
    // the gift is tugged toward the pull and springs back when it stops
    const tugTarget = (s.held || s.tap) && !s.opened ? 1 : 0;
    const seconds = Math.min(dt, 34) / 1000;
    s.tugVelocity += ((tugTarget - s.tug) * 260 - s.tugVelocity * 17) * seconds;
    s.tug += s.tugVelocity * seconds;
    if (giftSvg.current) {
      const tug = Math.abs(s.tug) < 0.002 ? 0 : s.tug;
      giftSvg.current.style.transform = tug ? `translate(${r1(1.6 * tug)}px, ${r1(-2.2 * tug)}px) rotate(${round2(0.6 * tug)}deg)` : "";
    }

    let end: Point;
    if (s.knit) {
      const {start, from, at} = s.knit;
      if (time < start) end = from.map((value, axis) => lerp(value, at[0]?.[axis] ?? value, easeInOut(clamp01(1 - (start - time) / GLIDE)))) as Point;
      else {
        const n = Math.min(at.length - 1, (time - start) / DURATION.knitNameStep), index = Math.floor(n), t = n - index;
        const a = at[index], b = at[Math.min(at.length - 1, index + 1)];
        end = a && b ? [lerp(a[0], b[0], t), lerp(a[1], b[1], t)] : from;
      }
    } else {
      const [x, y] = endAt(s.p * ROWS);
      end = [left + x, s.giftTop + y];
    }
    if (s.cut) {
      // the knitted name is cast off: the strand draws back off the edge
      const k = clamp01((time - s.cut) / 420);
      end = [lerp(s.cutFrom[0], width + 30, k * k), lerp(s.cutFrom[1], YARN_ENTRY_Y, k * k)];
    }
    s.end = end;

    // from the curled tail with its ring to the strand that runs off the right edge
    const blend = s.pullStart ? easeOut(clamp01((time - s.pullStart) / 320)) : 0;
    const exit: Point = [width + 16, YARN_ENTRY_Y];
    const sag = 6 + 30 * (1 - s.tension);
    const sway = lerp(10, 3, s.tension) * Math.sin(time / 170) + 4 * Math.sin(time / 430 + 1);
    const pulled = {
      c1: [lerp(end[0], exit[0], 0.34), lerp(end[1], exit[1], 0.34) + sag - 6 * s.tension] as Point,
      c2: [lerp(end[0], exit[0], 0.7) + sway, lerp(end[1], exit[1], 0.7) + sag * 0.7] as Point,
    };
    const tail = {c1: [right + TAIL.c1[0], s.giftTop + TAIL.c1[1]] as Point, c2: [right + TAIL.c2[0], s.giftTop + TAIL.c2[1]] as Point,
      end: [right + TAIL.end[0], s.giftTop + TAIL.end[1]] as Point};
    const mix = (a: Point, b: Point): Point => [lerp(a[0], b[0], blend), lerp(a[1], b[1], blend)];
    const p3 = mix(tail.end, exit);
    // the yarn moves: out of the gift toward the edge while pulling, back in toward the needle while knitting
    if (s.knit) s.crimpPhase += dt * CRIMP.flow;
    else if ((s.held || s.tap) && !s.opened) s.crimpPhase -= dt * CRIMP.flow;
    const d = strandPath(end, mix(tail.c1, pulled.c1), mix(tail.c2, pulled.c2), p3, CRIMP.amplitude, s.crimpPhase);
    path.setAttribute("d", d);
    if (ply.current) {
      ply.current.setAttribute("d", d);
      ply.current.style.strokeDashoffset = String(r1(-s.crimpPhase));
    }
    if (ring.current) {
      ring.current.setAttribute("cx", String(r1(p3[0])));
      ring.current.setAttribute("cy", String(r1(p3[1] - 11)));
      ring.current.style.opacity = String(round2(1 - blend));
    }
  }, [giftLeft]);

  const showNext = useCallback((delay: number) => {
    const next = q<HTMLElement>("[data-reveal-next]");
    if (!next) return;
    timers.current.push(window.setTimeout(() => {
      next.style.pointerEvents = "auto";
      next.removeAttribute("inert");
    }, delay));
    next.animate([{opacity: 0, transform: "translateY(16px)"}, {opacity: 1, transform: "none"}],
      {duration: prefersReducedMotion() ? DURATION.reduced : 360, delay, fill: "forwards", easing: EASE.interface});
  }, [q]);

  const finish = useCallback((instant: boolean, time = performance.now()) => {
    const s = state.current;
    s.done = true;
    progress.current?.setAttribute("aria-valuenow", "100");
    if (instant) {
      cancelAnimationFrame(frames.current.loop);
      s.running = false;
    } else {
      s.cut = time;
      s.cutFrom = s.knit?.at.at(-1) ?? s.end;
    }
    s.knit = null;
    setPhase("revealed");
    setAnnounce(`${labels.lead} ${latest.current.given ?? ""}`);
    haptic("success");
    const fade = (selector: string, keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
      const element = q<HTMLElement | SVGElement>(selector);
      if (!element) return;
      if (instant) element.style.opacity = String(keyframes.at(-1)?.opacity ?? 1);
      else element.animate(keyframes, {fill: "forwards", ...options});
    };
    fade("[data-yarn]", [{opacity: 1}, {opacity: 0}], {duration: 220, delay: 200});
    // the pine spreads out from the last stitch like a dye, so red never crossfades through brown
    const pine = q<HTMLElement>("[data-pine]");
    if (pine && instant) pine.style.opacity = "1";
    else if (pine) {
      const [x, y] = s.cutFrom.map(Math.round), reach = Math.ceil(Math.hypot(Math.max(x, s.width - x), Math.max(y, (stage.current?.offsetHeight ?? 844) - y)));
      pine.style.opacity = "1";
      pine.animate([{clipPath: `circle(0px at ${x}px ${y}px)`}, {clipPath: `circle(${reach}px at ${x}px ${y}px)`}],
        {duration: DURATION.groundToPine, easing: EASE.pine});
    }
    fade("[data-reveal-head]", [{opacity: 1}, {opacity: 0}], {duration: 250});
    fade("[data-reveal-lead]", [{opacity: 0, transform: "translateY(10px)"}, {opacity: 1, transform: "none"}], {duration: 400, delay: 350, easing: EASE.interface});
    fade("[data-reveal-flakes]", [{opacity: 0, transform: "translateY(-14px) rotate(-30deg)"}, {opacity: 1, transform: "none"}], {duration: 700, delay: 450, easing: EASE.interface});
    fade("[data-reveal-only]", [{opacity: 0}, {opacity: 1}], {duration: 300, delay: 700});
    fade("[data-reveal-band]", [{opacity: 0, transform: "translateY(12px)"}, {opacity: 1, transform: "none"}], {duration: 420, delay: 780, easing: EASE.interface});
    showNext(instant ? 0 : 950);
    callbacks.current.onRevealed?.();
  }, [labels.lead, q, showNext]);

  // the one frame loop: the hold or the tap pulls, the needle knits, the yarn follows
  const frame = useCallback((time: number) => {
    const s = state.current;
    // the hold counts real time held, even across a slow frame; the yarn's physics take short steps
    const elapsed = s.last ? Math.max(0, time - s.last) : 16, dt = Math.min(64, elapsed);
    s.last = time;
    if (!s.opened) {
      if (s.held) setProgress(s.p + elapsed / DURATION.unravelPerGift);
      else if (s.tap) setProgress(s.tap.from + (1 - s.tap.from) * rampedPull((time - s.tap.start) / DURATION.unravelTap));
      if (s.p >= 1 && !s.waiting) knitRef.current(time);
    }
    const knit = s.knit;
    if (knit && time >= knit.start) {
      const n = Math.floor((time - knit.start) / DURATION.knitNameStep) + 1;
      for (; knit.shown < Math.min(n, knit.stitches.length); knit.shown++) knit.stitches[knit.shown].setAttribute("data-on", "true");
      if (knit.shown >= knit.stitches.length) finish(false, time);
    }
    drawYarn(time, dt);
    if (s.cut && time - s.cut > 460) {
      s.running = false;
      return;
    }
    frames.current.loop = requestAnimationFrame(frame);
  }, [drawYarn, finish, setProgress]);

  const run = useCallback(() => {
    const s = state.current;
    if (s.running) return;
    s.running = true;
    s.last = 0;
    frames.current.loop = requestAnimationFrame(frame);
  }, [frame]);

  const openNow = useCallback(() => {
    const s = state.current;
    if (latest.current.given === null) {
      s.waiting = "open";
      return;
    }
    s.opened = true;
    s.p = 1;
    qa<SVGElement>(".fge-kr, .fge-ks").forEach((element) => element.setAttribute("data-gone", "true"));
    qa<SVGPathElement>(".fge-nm").forEach((stitch) => stitch.setAttribute("data-on", "true"));
    if (gift.current) gift.current.style.visibility = "hidden";
    finish(true);
  }, [finish, qa]);

  const measureNeedle = useCallback((): Point[] => {
    const svg = nameSvg.current, host = stage.current, needle = latest.current.nameStitches;
    if (!svg || !host || !needle.length) return [];
    const box = svg.getBoundingClientRect(), origin = host.getBoundingClientRect();
    const scale = box.width / (svg.viewBox.baseVal?.width || box.width || 1) || 1;
    return needle.map(({cx, cy}) => [box.left - origin.left + cx * scale, box.top - origin.top + cy * scale]);
  }, []);

  const knitName = useCallback((time = performance.now()) => {
    const s = state.current;
    if (s.opened) return;
    s.held = false;
    s.tap = null;
    if (latest.current.given === null) {
      // the gift is open but the name is still on its way
      s.waiting = "knit";
      setPhase("watching");
      return;
    }
    s.opened = true;
    setPhase("watching");
    timers.current.push(window.setTimeout(() => {
      if (gift.current) gift.current.style.visibility = "hidden";
    }, DURATION.unravelStitch + 60));
    s.knit = {start: time + GLIDE, from: s.end, stitches: qa<SVGPathElement>(".fge-nm"), at: measureNeedle(), shown: 0};
    run();
  }, [measureNeedle, qa, run]);
  const knitRef = useRef(knitName);
  useLayoutEffect(() => {
    knitRef.current = knitName;
  });

  // the name arrived after the gift had already come undone
  useEffect(() => {
    const s = state.current;
    if (given === null || !s.waiting) return;
    const waiting = s.waiting;
    s.waiting = null;
    if (waiting === "open") openNow();
    else knitName();
  }, [given, knitName, openNow]);

  const startPull = useCallback(() => {
    const s = state.current;
    if (s.p === 0) callbacks.current.onStart?.();
    if (!s.pullStart) s.pullStart = performance.now();
    run();
  }, [run]);

  const begin = useCallback(() => {
    const s = state.current;
    if (s.held || s.opened) return;
    if (prefersReducedMotion()) {
      callbacks.current.onStart?.();
      openNow();
      return;
    }
    s.held = true;
    s.tap = null;
    setPhase("holding");
    startPull();
  }, [openNow, startPull]);

  const release = useCallback(() => {
    const s = state.current;
    if (!s.held) return;
    s.held = false;
    if (!s.opened && s.p < 1) setPhase(s.p < 0.07 ? "short" : "paused");
  }, []);

  const tapOpen = useCallback(() => {
    const s = state.current;
    if (s.opened || s.tap) return;
    if (prefersReducedMotion()) {
      callbacks.current.onStart?.();
      openNow();
      return;
    }
    s.held = false;
    s.tap = {from: s.p, start: performance.now()};
    startPull();
  }, [openNow, startPull]);

  useEffect(() => {
    const s = state.current, all = frames.current, pending = timers.current, host = stage.current;
    // the resting tail, drawn once; frames run only once the yarn moves
    const measure = () => {
      const origin = host?.getBoundingClientRect(), box = gift.current?.getBoundingClientRect();
      s.width = origin?.width || s.width || 390;
      if (origin && box?.height) s.giftTop = box.top - origin.top;
      if (s.knit) s.knit.at = measureNeedle();
    };
    measure();
    drawYarn(performance.now(), 16);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      measure();
      if (!s.running && !s.done) drawYarn(performance.now(), 16);
    });
    if (host) {
      observer?.observe(host);
      for (const element of host.querySelectorAll("[data-reveal-head], [data-reveal-name]")) observer?.observe(element);
    }
    window.addEventListener("blur", release);
    return () => {
      observer?.disconnect();
      window.removeEventListener("blur", release);
      // Effect replay can follow the first input. Stop user-started motion only after a real unmount.
      queueMicrotask(() => {
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the live ref distinguishes effect replay from a real unmount
        if (stage.current) return;
        cancelAnimationFrame(all.loop);
        pending.forEach((timer) => window.clearTimeout(timer));
      });
    };
  }, [drawYarn, measureNeedle, release]);

  const title = phase === "holding" || phase === "short" || phase === "paused" ? labels.holding
    : phase === "watching" || phase === "revealed" ? labels.watching : labels.ready;
  const hint = {ready: labels.readyHint, holding: labels.holdingHint, short: labels.holdLonger, paused: labels.letGo,
    watching: labels.watchingHint, revealed: labels.watchingHint}[phase];
  const revealed = phase === "revealed";
  // the knit never changes after the first render; the stitches are driven by data attributes
  const giftKnit = useMemo(() => giftRows.map((row, index) => (
    <g key={index} className="fge-kr" data-gone="false">
      {row.map((stitch, column) => (
        <path key={column} className="fge-ks" d={stitch.d} data-gone="false"
          style={{fill: yarnPaint(stitch.gold ? "var(--color-gold)" : "var(--color-yarn-white)"), "--pull": stitch.pull} as CSSProperties} />
      ))}
    </g>
  )), [giftRows]);
  const nameKnit = useMemo(() => nameStitches.map((stitch, index) => (
    <path key={index} className="fge-nm" d={stitch.d} data-on="false" style={{fill: yarnPaint("var(--color-yarn-white)")}} />
  )), [nameStitches]);
  const flakes = useMemo(() => <><Snowflake cell={5} /><Snowflake cell={5} /></>, []);
  const band = useMemo(() => <FairIsleBand kind="flake" cell={7} />, []);

  return (
    <div ref={stage} className={`fge-reveal relative isolate grid ${fit ? "min-h-min" : "min-h-[720px]"} flex-1 overflow-hidden text-snow-white`}
      style={{gridTemplateColumns: "minmax(0, 1fr)",
        gridTemplateRows: "minmax(min-content, 1fr)"}}
      data-reveal={phase} data-reveal-fit={fit ? "" : undefined}>
      <div data-pine="" data-ground="pine" className="fge-ground pointer-events-none absolute inset-0 -z-10" style={{opacity: 0}} />

      <div className="col-start-1 row-start-1 flex min-w-0 flex-col pt-6 pb-[34px]">
        <div data-reveal-head="" className="flex flex-col gap-2 px-edge"
          aria-hidden={revealed}>
          <Title className="text-title">{title}</Title>
          <p className="text-lead" aria-live="polite">{hint}</p>
          {/* right under the words, so it is on the first screen at every size, above any step's own buttons */}
          {(phase === "ready" || phase === "holding" || phase === "short" || phase === "paused") && (
            <TextButton className="-ml-3 self-start text-left" onClick={tapOpen}>{labels.tapToOpen}</TextButton>
          )}
        </div>

        <div aria-hidden="true" className="min-h-4 flex-1" />
        <button ref={gift} type="button" aria-label={labels.gift} className="fge-gift relative mx-auto shrink-0 p-0"
          style={{width: GW, height: GH}}
          onPointerDown={(event) => {
            event.preventDefault();
            try {
              event.currentTarget.setPointerCapture(event.pointerId);
            } catch {
              // the pointer may already be gone
            }
            begin();
          }}
          onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release} onBlur={release}
          onContextMenu={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if ((event.key === " " || event.key === "Enter") && !event.repeat) {
              event.preventDefault();
              begin();
            }
          }}
          onKeyUp={(event) => {
            if (event.key === " " || event.key === "Enter") {
              event.preventDefault();
              release();
            }
          }}>
          <svg ref={giftSvg} width={GW} height={round2(GH)} viewBox={`0 0 ${GW} ${round2(GH)}`} aria-hidden="true" className="fge-yarn block overflow-visible">
            {giftKnit}
          </svg>
        </button>
        <div aria-hidden="true" className="min-h-6 flex-[2]" />
      </div>

      {/* the yarn sits over the gift: the strand runs across the rows it is pulling */}
      <svg data-yarn="" aria-hidden="true" className="fge-yarn pointer-events-none absolute inset-0 size-full">
        <path ref={yarn} d="" fill="none" stroke="var(--color-yarn-white)" strokeWidth={4.5} strokeLinecap="round" />
        <path ref={ply} d="" fill="none" stroke="var(--card-track)" strokeWidth={4.5} strokeDasharray="1.6 3.2" />
        <circle ref={ring} data-ring="" cx={0} cy={GIFT_TOP - 52} r={11} fill="none" stroke="var(--color-gold)" strokeWidth={5} />
      </svg>
      <span ref={progress} role="progressbar" aria-label={labels.progress} aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={0} className="sr-only" />

      <div className="pointer-events-none col-start-1 row-start-1 flex min-w-0 flex-col pb-[34px]">
        <div aria-hidden="true" className="min-h-2 max-h-[150px] flex-[2]" />
        <div data-reveal-name="" className="flex flex-col items-center gap-5 px-edge">
          <div data-reveal-flakes="" className="flex gap-[70px]" style={{opacity: 0}}>
            {flakes}
          </div>
          <p data-reveal-lead="" className="text-section font-bold" style={{opacity: 0}}>{labels.lead}</p>
          {stitched ? (
            <svg ref={nameSvg} aria-hidden="true" width={nameWidth} height={nameHeight} viewBox={`0 0 ${nameWidth} ${nameHeight}`} className="fge-yarn block h-auto w-auto max-h-24 max-w-full shrink-0 overflow-visible">
              {nameKnit}
            </svg>
          ) : (
            <p aria-hidden="true" className="max-w-full text-center text-title wrap-anywhere font-bold uppercase transition-opacity duration-500 reduce-motion:transition-none"
              style={{opacity: revealed ? 1 : 0}}>{name}</p>
          )}
          <div data-reveal-only="" className="max-w-full" style={{opacity: 0}}><OnlyYou>{labels.onlyYou}</OnlyYou></div>
        </div>
        <div className="sr-only" aria-live="assertive">{revealed && <Title>{announce}</Title>}</div>

        <div aria-hidden="true" className="min-h-3 flex-1" />
        <div data-reveal-band="" className="shrink-0" style={{opacity: 0}}>
          {band}
        </div>
        <div aria-hidden="true" className="min-h-3 flex-1" />
        <div data-reveal-next="" inert className="flex shrink-0 flex-col gap-1.5 px-edge"
          style={{opacity: 0, pointerEvents: "none"}}>
          {next}
        </div>
      </div>
    </div>
  );
}
