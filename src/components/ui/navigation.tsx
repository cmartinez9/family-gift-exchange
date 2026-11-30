"use client";

import {startTransition, useMemo, type ComponentProps, type MouseEvent} from "react";
import {Link, useRouter} from "@/i18n/navigation";
import {trailUrl} from "./back-trail";
import {beginMove, goBack, openFrom} from "./motion/page-motion";

/**
 * How a navigation moves (design/DESIGN.md#motion; ui.css draws each one):
 * push — going deeper: the page comes in from the right in 360ms, the parent slides 30% left and dims.
 * back — the mirror of push, or, from a page a card opened, the page closing back into that card.
 * open — a card that stands for a page grows into it; going back closes it into the card again.
 * step, step-back — the next step of a flow and the one before: a short move and a crossfade; the step bar stays.
 * tab — a 200ms crossfade; tabs never slide. fade — the same crossfade between unrelated screens.
 * With reduced motion, every one is a 160ms crossfade.
 */
export type PageTransition = "push" | "back" | "open" | "step" | "step-back" | "tab" | "fade";

export const TRANSITION_TYPES: Readonly<Record<PageTransition, string[]>> = {
  push: ["fge-push"],
  back: ["fge-back"],
  open: ["fge-open"],
  step: ["fge-step"],
  "step-back": ["fge-step-back"],
  tab: ["fge-tab"],
  fade: ["fge-fade"],
};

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
    <Link {...props} transitionTypes={transition ? TRANSITION_TYPES[transition] : props.transitionTypes}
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
        router.push(href, {transitionTypes: TRANSITION_TYPES[transition]});
      });
    },
    replace(href: string, transition: PageTransition) {
      startTransition(() => {
        startMove(transition, href);
        router.replace(href, {transitionTypes: TRANSITION_TYPES[transition]});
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
