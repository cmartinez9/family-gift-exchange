"use client";

import {trailUrl} from "../back-trail";
import {DURATION} from "./easing";

/**
 * How the next screen arrives. One motion system for every move between screens (design/DESIGN.md#motion):
 * push — going deeper: the page comes in from the right; the parent slides 30% left and dims.
 * back — the exact mirror of push.
 * open — a card becomes its page: the page grows out of the card. close is its mirror, back into the card.
 * swipe — an edge swipe let go past the threshold: back, carried on from where the finger left the page.
 * step — the next step of a flow: the content moves a short way left and crossfades; the step bar stays.
 * step-back — the mirror of step.
 * tab — a crossfade; tabs never slide. fade — the same crossfade, between screens that are not above or
 * beside each other (signing in, finishing onboarding).
 * none — no motion: the browser's own back and forward, which Safari animates itself.
 * With reduced motion every move except none is a 160ms crossfade.
 *
 * The move is written on <html> as data-move when the person asks for it (a tap, a submit, a gesture), so
 * it survives however long the server takes; ui.css draws each move from it. It is cleared once the new
 * screen has arrived and its motion has played.
 */
export type PageMove = "push" | "back" | "open" | "close" | "swipe" | "step" | "step-back" | "tab" | "fade" | "none";

/** How long each move plays, for clearing it afterwards; ui.css owns the motion itself. */
const PLAYS: Readonly<Record<PageMove, number>> = {
  push: DURATION.page, back: DURATION.page, open: DURATION.page, close: DURATION.page, swipe: DURATION.page,
  step: DURATION.step, "step-back": DURATION.step, tab: DURATION.fade, fade: DURATION.fade, none: 0,
};
/** A move nobody arrived for (a link to the screen you are on) is forgotten after this long. */
const STALE = 10_000;
const VARS = ["--move-dy", "--move-left", "--move-right", "--move-height", "--move-x", "--move-dim", "--move-ms"] as const;
const OPENED = "fge-opened:";

let current: {id: number; move: PageMove; at: number} | null = null;
let ids = 0;
let staleTimer = 0;

function root() {
  return document.documentElement;
}

function clear(id: number) {
  if (current?.id !== id) return;
  current = null;
  const html = root();
  delete html.dataset.move;
  for (const name of VARS) html.style.removeProperty(name);
}

/** The move on its way, if it is still fresh. */
export function pendingMove(): PageMove | null {
  if (!current || performance.now() - current.at > STALE) return null;
  return current.move;
}

/**
 * Starts a move: called when the person taps, submits or lets go, before the navigation it starts.
 * `vars` are the numbers a move needs (where the card is, where the finger left the page).
 */
export function beginMove(move: PageMove, vars: Partial<Record<(typeof VARS)[number], string>> = {}) {
  if (typeof document === "undefined") return;
  const id = ++ids;
  current = {id, move, at: performance.now()};
  const html = root();
  for (const name of VARS) html.style.removeProperty(name);
  for (const [name, value] of Object.entries(vars)) html.style.setProperty(name, value);
  html.dataset.move = move;
  window.clearTimeout(staleTimer);
  staleTimer = window.setTimeout(() => clear(id), STALE);
}

/**
 * Called by the arriving screen once it is on screen: lets the move play out, then clears it. Arrivals and
 * stitched words inside a screen that came by a move are already in place (see `holdArrivals`).
 */
export function settleMove() {
  const pending = current;
  if (!pending) return;
  // reduced motion plays a shorter crossfade, which this also covers
  window.setTimeout(() => clear(pending.id), PLAYS[pending.move] + 120);
}

/**
 * A screen that arrives by a move brings its cards and stitched words with it: they do not knit or rise in a
 * second time after the page has moved. Marks them, before the first paint, so their entrance never starts.
 * Things that appear later (a new item, the next card) still arrive.
 */
export function holdArrivals(screen: Element | null) {
  if (!screen || !pendingMove()) return;
  for (const element of screen.querySelectorAll(".fge-arrive:not([data-arrived]), .fge-arrive-one:not([data-arrived]), .fge-knit:not([data-arrived])")) {
    (element as HTMLElement).dataset.arrived = "";
  }
}

// ---------------- open and close: a card becomes its page, and goes back into it ----------------

type Opened = {from: string; to: string; top: number; left: number; right: number; height: number};

/** A screen's path without its language, as links name it: "/" for Home, "/exchanges/…" for your person. */
function pathOf(url: string) {
  return trailUrl(new URL(url, window.location.href).pathname.replace(/(.)\/$/, "$1"), "").url;
}

/** The page column on screen now: what an arriving page lines up with. */
function column() {
  const main = document.querySelector("main");
  return main?.getBoundingClientRect() ?? new DOMRect(0, 0, window.innerWidth, window.innerHeight);
}

/** Where the card sits against the page column, as the page that grows out of it needs it. */
function cardVars(card: DOMRect, page: DOMRect, dy: number) {
  return {
    "--move-dy": `${Math.round(dy)}px`,
    "--move-left": `${Math.max(0, Math.round(card.left - page.left))}px`,
    "--move-right": `${Math.max(0, Math.round(page.right - card.right))}px`,
    "--move-height": `${Math.round(card.height)}px`,
  };
}

/**
 * Opens the page a card stands for, growing it out of the card. Remembers the card, so going back from that
 * page to this screen closes the page into it again.
 */
export function openFrom(card: Element, href: string) {
  // the card's own box, without the press that may still be shrinking it
  const box = card.getBoundingClientRect();
  const width = card instanceof HTMLElement ? card.offsetWidth : box.width;
  const height = card instanceof HTMLElement ? card.offsetHeight : box.height;
  const rect = new DOMRect(box.left + (box.width - width) / 2, box.top + (box.height - height) / 2, width, height);
  const page = column();
  // the new page starts at the top of the column, where this one's top would be when scrolled to the top
  const top = page.top + window.scrollY;
  if (rect.height <= 0 || rect.bottom < 0 || rect.top > window.innerHeight) return beginMove("push");
  const record: Opened = {from: pathOf(window.location.href), to: pathOf(href), top: rect.top + window.scrollY - top,
    left: rect.left - page.left, right: page.right - rect.right, height: rect.height};
  try {
    sessionStorage.setItem(OPENED + record.to, JSON.stringify(record));
  } catch {
    // private mode: back slides instead of closing into the card
  }
  beginMove("open", cardVars(rect, page, rect.top - top));
}

/**
 * Goes back to `href`. A page that grew out of a card on that screen closes back into the card, when the card
 * will be on screen there; otherwise back is the mirror of push.
 */
export function goBack(href: string) {
  let record: Opened | null = null;
  try {
    record = JSON.parse(sessionStorage.getItem(OPENED + pathOf(window.location.href)) ?? "null") as Opened | null;
  } catch {
    record = null;
  }
  const page = column();
  // the screen back returns to opens at its top, so the card sits where it sat on a screen scrolled to the top
  const cardTop = record ? record.top + Math.max(0, page.top + window.scrollY) : 0;
  if (!record || record.from !== pathOf(href) || cardTop + record.height > window.innerHeight) return beginMove("back");
  const card = new DOMRect(page.left + record.left, cardTop, page.width - record.left - record.right, record.height);
  beginMove("close", cardVars(card, page, cardTop - page.top));
}

/** An edge swipe let go `x` pixels across: back carries on from there, in the time the rest of the way takes. */
export function swipeBack(x: number, width: number) {
  const done = Math.max(0, Math.min(1, x / Math.max(1, width)));
  beginMove("swipe", {
    "--move-x": `${Math.round(x)}px`,
    // the parent has already come this far out of the shade while you dragged
    "--move-dim": String(Math.round((0.8 + 0.2 * done) * 100) / 100),
    "--move-ms": `${Math.round(Math.max(DURATION.reduced, DURATION.page * (1 - done)))}ms`,
  });
}

// ---------------- moves nobody tapped for ----------------

let listening = false;

/**
 * Installs the moves that start outside a link: the browser's back and forward (Safari animates its own swipe,
 * so the page does not move a second time) and a form whose answer takes you to another screen. A form names
 * its move with data-move; any other form crossfades.
 */
export function listenForMoves() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("popstate", () => beginMove("none"));
  // capture: React handles a form's action at the document and prevents the browser's own submit
  document.addEventListener("submit", (event) => {
    const form = event.target instanceof HTMLFormElement ? event.target : null;
    beginMove((form?.dataset.move as PageMove | undefined) ?? "fade");
  }, true);
}
