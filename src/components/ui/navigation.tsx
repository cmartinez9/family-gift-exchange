"use client";

import {startTransition, useMemo, type ComponentProps, type MouseEvent} from "react";
import {Link, useRouter} from "@/i18n/navigation";
import {trailUrl} from "./back-trail";
import {beginMove, goBack, openFrom} from "./motion/page-motion";

/**
 * Navigation choices for links and code. Choreography and reduced-motion policy live in
 * design/DESIGN.md#motion; ui.css draws each move.
 */
export type PageTransition = "push" | "back" | "open" | "step" | "step-back" | "tab" | "fade";

/** Starts the move for a navigation about to happen from `from` (a link, a card) to `href`. */
export function startMove(transition: PageTransition, href: string, from?: Element | null) {
  const destination = new URL(href, window.location.href);
  const next = trailUrl(destination.pathname.replace(/(.)\/$/, "$1"), "");
  const here = trailUrl(window.location.pathname.replace(/(.)\/$/, "$1"), "");
  if (destination.origin === window.location.origin && next.url === here.url
    && (!next.language || next.language === here.language) && destination.search === window.location.search) return;
  if (transition === "open" && from) openFrom(from, href);
  else if (transition === "back") goBack(href);
  else beginMove(transition === "open" ? "push" : transition);
}

/** True for a plain tap or click: one that follows the link in this tab. */
function followsHere(event: MouseEvent<HTMLAnchorElement>) {
  const target = event.currentTarget.getAttribute("target");
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
    && (!target || target === "_self");
}

/** A link that tells the next page how to arrive. */
export function AppLink({transition, onClick, ...props}: ComponentProps<typeof Link> & {transition?: PageTransition}) {
  return (
    <Link {...props}
      onClick={(event) => {
        onClick?.(event);
        if (transition && followsHere(event)) startMove(transition, event.currentTarget.href, event.currentTarget);
      }} />
  );
}

/** The router, for a move that starts in code (a step's Next button, a finished form). */
export function useMoveRouter() {
  const router = useRouter();
  return useMemo(() => ({
    push(href: string, transition: PageTransition) {
      startTransition(() => {
        startMove(transition, href);
        router.push(href);
      });
    },
    replace(href: string, transition: PageTransition) {
      startTransition(() => {
        startMove(transition, href);
        router.replace(href);
      });
    },
  }), [router]);
}

/** Moves between two views a component shows in turn (each its own keyed Screen), as one step of a flow. */
export function moveView(transition: PageTransition, update: () => void) {
  startTransition(() => {
    beginMove(transition === "open" ? "push" : transition);
    update();
  });
}
