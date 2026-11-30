"use client";

import {usePathname, useSearchParams} from "next/navigation";
import {createContext, use, useContext, useEffect, useSyncExternalStore, type ReactNode} from "react";
import {routing} from "@/i18n/routing";

/**
 * Where back goes: the screen you came from, by the name it gave itself, as on iOS.
 *
 * Every Screen marks itself on the trail as it opens. A tab root (Home, My list, Family) starts the trail
 * over; a pushed page goes on top, or, when it is already on the trail, cuts it back to itself, so going
 * back never stacks up. Any other screen (signing in, onboarding, a recovery page) clears it, so back
 * never returns to a step that is over. A pushed page's back row then names the screen under it and goes
 * there. With nothing under it (a shared link, a notification, a key, a reload: the trail lives only in
 * this page's memory) or a screen that gave no name, the back row keeps the parent the page named itself.
 *
 * The trail belongs to one person in one language: when you start or stop helping someone, sign in as
 * someone else, or change language, the old trail no longer counts, so back never lands on a screen
 * that person cannot see or names it in the other language.
 */

export type TrailKind = "tab" | "push" | "root";
type Entry = {url: string; name?: string};

/** Query values that only report what just happened ("Saved"); going back to the screen drops them. */
const TRANSIENT = ["done", "reported", "fixed", "check"];
const LIMIT = 40;

let trail: {scope: string; entries: Entry[]} = {scope: "", entries: []};
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
/** The trail as it stands. */
export const readTrail = () => trail;
const serverSnapshot = () => null;

/**
 * The screen's address as back would return to it, and its language: the path without the language
 * (links add it back), and the query without what only reported what just happened.
 */
export function trailUrl(pathname: string, search: string) {
  const [, first, ...rest] = pathname.split("/");
  const language = (routing.locales as readonly string[]).includes(first) ? first : "";
  const path = language ? `/${rest.join("/")}` : pathname;
  const query = new URLSearchParams(search);
  for (const key of TRANSIENT) query.delete(key);
  const kept = query.toString();
  return {language, url: kept ? `${path}?${kept}` : path};
}

/** Puts a screen on the trail. */
export function markTrail(scope: string, kind: TrailKind, url: string, name?: string) {
  const entries = trail.scope === scope ? trail.entries : [];
  let next: Entry[];
  if (kind === "root") next = [];
  else if (kind === "tab") next = [{url, name}];
  else {
    const at = entries.findLastIndex((entry) => entry.url === url);
    next = at >= 0 ? [...entries.slice(0, at), {url, name}] : [...entries, {url, name}].slice(-LIMIT);
  }
  trail = {scope, entries: next};
  listeners.forEach((listener) => listener());
}

/** Forgets the trail, as a reload does. */
export function resetTrail() {
  trail = {scope: "", entries: []};
  listeners.forEach((listener) => listener());
}

/**
 * Where back goes from `url`: the named screen under it on the trail, or the fallback. Works whether or
 * not `url` itself is on the trail yet (its back row renders before it marks itself).
 */
export function backFrom<T extends {href: string; label: string}>(state: typeof trail | null, scope: string, url: string, fallback: T) {
  if (!state || state.scope !== scope) return fallback;
  const {entries} = state;
  const at = entries.findLastIndex((entry) => entry.url === url);
  const under = at >= 0 ? entries[at - 1] : entries.at(-1);
  if (!under?.name || under.url === url) return fallback;
  return {...fallback, href: under.url, label: under.name};
}

const ScopeContext = createContext<Promise<string> | string>("");

/** Who the trail belongs to: the shared layout passes the person signed in and the one they act for. */
export function BackTrailScope({scope, children}: {scope: Promise<string> | string; children: ReactNode}) {
  return <ScopeContext value={scope}>{children}</ScopeContext>;
}

/** This screen's place on the trail: its address, and whose trail it is. */
function useHere() {
  const value = useContext(ScopeContext);
  const person = typeof value === "string" ? value : use(value);
  // both are null outside the app router (a component rendered on its own)
  const {language, url} = trailUrl(usePathname() ?? "", useSearchParams()?.toString() ?? "");
  return {scope: `${language}|${person}`, url};
}

/** Marks the screen on the trail once it is open. Rendered by Screen. */
export function TrailMark({kind, name}: {kind: TrailKind; name?: string}) {
  const {scope, url} = useHere();
  useEffect(() => {
    markTrail(scope, kind, url, name);
  }, [scope, kind, url, name]);
  return null;
}

/** The back destination for this page: where the person came from, or `fallback` with no trail. */
export function useBack(fallback: {href: string; label: string}) {
  const {scope, url} = useHere();
  const state = useSyncExternalStore(subscribe, readTrail, serverSnapshot);
  return backFrom(state, scope, url, fallback);
}

/**
 * Where back goes from the open screen right now, for a gesture that finishes outside rendering. By then
 * the screen has marked itself, so the trail already belongs to whoever is looking at it.
 */
export function backHrefNow(fallback: string) {
  const {url} = trailUrl(window.location.pathname, window.location.search);
  return backFrom(trail, trail.scope, url, {href: fallback, label: ""}).href;
}
