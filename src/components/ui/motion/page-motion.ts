"use client";

import {useEffect, useRef, type FormEvent} from "react";
import {trailUrl} from "../back-trail";
import {DURATION} from "./easing";

/**
 * Screen moves: choreography and reduced-motion policy live in design/DESIGN.md#motion.
 *
 * The move is written on <html> as data-move when the person asks for it (a tap, a submit, a gesture), so
 * it survives however long the server takes; ui.css draws each move from it. Form integration lives in
 * docs/architecture.md#design-system.
 */
export type PageMove = "push" | "back" | "open" | "close" | "swipe" | "step" | "step-back" | "tab" | "fade" | "none";

const VARS = ["--move-dy", "--move-left", "--move-right", "--move-height", "--move-x", "--move-dim", "--move-ms"] as const;

let current: {id: number; move: PageMove; closing?: {to: string; page: DOMRect}} | null = null;
let opened: (Opened & {arrived: boolean}) | null = null;
let committedUrl: string | null = null;
let ids = 0;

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

function expireMove(id: number) {
  window.setTimeout(() => {
    if (current?.id === id) settleMove();
  }, DURATION.page);
}

export function pendingMove(): PageMove | null {
  return current?.move ?? null;
}

/**
 * Starts a move: called when the person taps, submits or lets go, before the navigation it starts.
 * `vars` are the numbers a move needs (where the card is, where the finger left the page).
 */
export function beginMove(move: PageMove, vars: Partial<Record<(typeof VARS)[number], string>> = {}) {
  if (typeof document === "undefined") return;
  const id = ++ids;
  current = {id, move};
  const html = root();
  for (const name of VARS) html.style.removeProperty(name);
  for (const [name, value] of Object.entries(vars)) html.style.setProperty(name, value);
  html.dataset.move = move;
  return () => expireMove(id);
}

/**
 * Called by the arriving screen once it is on screen: lets the move play out, then clears it. Arrivals and
 * stitched words inside a screen that came by a move are already in place (see `holdArrivals`).
 */
export function settleMove() {
  const pending = current;
  if (!pending) return;
  const settle = () => {
    if (current?.id !== pending.id) return;
    // Playback can outlast its nominal duration. Keep its styles until completion or cancellation.
    if (typeof CSS !== "undefined" && CSS.supports("selector(:active-view-transition)")
      && root().matches(":active-view-transition")) window.requestAnimationFrame(settle);
    else clear(pending.id);
  };
  settle();
}

export function useFormMove(pending: boolean) {
  const request = useRef<number | null>(null);
  useEffect(() => {
    const id = request.current;
    if (pending || id === null) return;
    request.current = null;
    expireMove(id);
  });
  return (event: FormEvent<HTMLFormElement>) => {
    request.current = event.currentTarget.dataset.move ? current?.id ?? null : null;
  };
}

export function commitMove() {
  committedUrl = window.location.pathname + window.location.search;
  const url = screenUrl(window.location.href);
  if (opened) {
    if (url === opened.to) opened.arrived = true;
    else if (opened.arrived || url !== opened.from) opened = null;
  }
}

/**
 * A screen that arrives by a move brings its cards and stitched words with it: they do not knit or rise in a
 * second time after the page has moved. Marks them, before the first paint, so their entrance never starts.
 * Things that appear later (a new item, the next card) still arrive.
 */
export function holdArrivals(screen: Element | null) {
  if (!screen) return;
  const arriving = pendingMove() !== null || (typeof CSS !== "undefined" && CSS.supports("selector(:active-view-transition)")
    && root().matches(":active-view-transition"));
  if (!arriving) return;
  for (const element of screen.querySelectorAll(".fge-arrive > :not([data-arrived]), .fge-arrive-one:not([data-arrived]), .fge-knit .fge-st:not([data-arrived])")) {
    (element as HTMLElement).dataset.arrived = "";
  }
  const closing = current?.closing;
  if (closing) {
    const card = [...screen.querySelectorAll<HTMLAnchorElement>("[data-pass][href]")]
      .find((element) => screenUrl(element.href) === closing.to);
    const box = card?.getBoundingClientRect();
    // Navigation resets scroll after layout effects in WebKit; use the card's final position at the top.
    const rect = box && new DOMRect(box.left, box.top + window.scrollY, box.width, box.height);
    if (rect && rect.height > 0 && rect.top >= 0 && rect.bottom <= window.innerHeight) {
      opened = null;
      beginMove("close", cardVars(rect, closing.page, rect.top - closing.page.top));
    }
  }
}

// ---------------- open and close: a card becomes its page, and goes back into it ----------------

type Opened = {from: string; to: string};

function screenUrl(url: string) {
  const {pathname, search} = new URL(url, window.location.href);
  return trailUrl(pathname.replace(/(.)\/$/, "$1"), search).url;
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
  opened = {from: screenUrl(window.location.href), to: screenUrl(href), arrived: false};
  beginMove("open", cardVars(rect, page, rect.top - top));
}

/**
 * Goes back to `href`. A page that grew out of a card on that screen closes back into the card, when the card
 * will be on screen there; otherwise back is the mirror of push.
 */
export function goBack(href: string) {
  const record = opened?.to === screenUrl(window.location.href) ? opened : null;
  beginMove("back");
  if (record?.from === screenUrl(href) && current) current.closing = {to: record.to, page: column()};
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
 * its move with data-move.
 */
export function listenForMoves() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  const start = document.startViewTransition;
  if (start) {
    document.startViewTransition = function (...args) {
      const pending = current;
      const transition = start.apply(this, args);
      if (pending) {
        const finish = () => clear(pending.id);
        void transition.finished.then(finish, finish);
      }
      return transition;
    };
  }
  // A cached restore can commit before this listener runs; no later arrival will settle that request.
  window.addEventListener("popstate", () => {
    beginMove("none");
    if (committedUrl === window.location.pathname + window.location.search) settleMove();
  }, true);
  // capture: React handles a form's action at the document and prevents the browser's own submit
  document.addEventListener("submit", (event) => {
    const form = event.target instanceof HTMLFormElement ? event.target : null;
    if (form?.dataset.move) beginMove(form.dataset.move as PageMove);
  }, true);
}
