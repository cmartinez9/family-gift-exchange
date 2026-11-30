"use client";

import {useEffect, useLayoutEffect, useRef, type ReactNode} from "react";
import {useRouter} from "@/i18n/navigation";
import {backHrefNow} from "../back-trail";
import {BACK_SWIPE_DISTANCE, DURATION, EASE, EDGE_WIDTH, FLICK_VELOCITY} from "./easing";
import {haptic} from "./haptic";
import {swipeBack} from "./page-motion";
import {prefersReducedMotion} from "./reduced-motion";

/**
 * Swiping from the left edge goes back, as in iOS: the page follows the finger and finishes past 120px
 * or on a flick; otherwise it settles back. The parent page is not rendered underneath while you drag, so
 * the ground shows, dimmed, where the parent would be. Let go past the threshold and back carries on from
 * where the page is: it stays under your finger's last place until the parent is ready, then slides the rest
 * of the way out while the parent comes in (page-motion.ts swipeBack). Destination policy is shared with the
 * back row through back-trail; see design/DESIGN.md#navigation.
 */
export function EdgeSwipeBack({href, children}: {href: string; children: ReactNode}) {
  const router = useRouter();
  const page = useRef<HTMLDivElement>(null);
  const under = useRef<HTMLDivElement>(null);
  const address = useRef<string | null>(null);

  useLayoutEffect(() => {
    const next = window.location.href;
    if (address.current === next) return;
    address.current = next;
    if (page.current) page.current.style.transform = "";
    if (under.current) {
      under.current.style.display = "none";
      under.current.style.transform = "";
      under.current.style.filter = "";
    }
  });

  useEffect(() => {
    const element = page.current, shade = under.current;
    if (!element || !shade) return;
    let drag: {x0: number; y0: number; t0: number; dx: number; id: number; left: number; horizontal: boolean | null} | null = null;

    // Listened for on the document: while a move between screens plays, the screen is drawn by the view
    // transition and does not take the pointer itself, so a swipe started then lands on the page's root.
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || document.querySelector("dialog[open]")) return;
      const target = event.target instanceof Node ? event.target : null;
      if (!target || !(element.contains(target) || target === document.documentElement || target === document.body)) return;
      const left = element.getBoundingClientRect().left;
      if (event.clientX - left > EDGE_WIDTH) return;
      drag = {x0: event.clientX, y0: event.clientY, t0: performance.now(), dx: 0, id: event.pointerId, left, horizontal: null};
    };
    let prefetched = false;
    const move = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.id) return;
      const dx = Math.max(0, event.clientX - drag.x0), dy = Math.abs(event.clientY - drag.y0);
      if (drag.horizontal === null && (dx > 8 || dy > 8)) {
        drag.horizontal = dx > dy;
        if (!drag.horizontal) {
          drag = null;
          return;
        }
        try {
          element.setPointerCapture(event.pointerId);
        } catch {
          // the pointer already went; the drag still ends on the document
        }
        // the ground under the page, whatever it is on this screen
        shade.style.backgroundColor = getComputedStyle(document.body).backgroundColor;
        shade.style.display = "block";
        // the parent may well be where this ends: ask for it now, so letting go finds it ready
        if (!prefetched) {
          prefetched = true;
          router.prefetch?.(backHrefNow(href));
        }
      }
      if (!drag.horizontal) return;
      drag.dx = dx;
      element.style.transform = `translateX(${dx}px)`;
      shade.style.transform = `translateX(${-117 + dx * 0.3}px)`;
      shade.style.filter = `brightness(${0.8 + (0.2 * dx) / element.offsetWidth})`;
    };
    const end = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.id) return;
      const {dx, t0, horizontal} = drag;
      drag = null;
      if (!horizontal) return;
      const velocity = dx / Math.max(1, performance.now() - t0);
      const reduce = prefersReducedMotion();
      if (event.type === "pointerup" && (dx > BACK_SWIPE_DISTANCE || velocity > FLICK_VELOCITY)) {
        haptic("soft");
        // the page stays where the finger left it, and the parent comes in under it: no ground in between
        shade.style.display = "none";
        swipeBack(dx, element.offsetWidth);
        const to = backHrefNow(href);
        router.push(to);
        return;
      }
      element.style.transform = "";
      shade.style.transform = "";
      shade.style.filter = "";
      element.animate([{transform: `translateX(${dx}px)`}, {transform: "none"}], {duration: reduce ? 0 : DURATION.backSwipeCancel, easing: EASE.interface});
      shade.animate([{transform: `translateX(${-117 + dx * 0.3}px)`}, {transform: "translateX(-30%)"}],
        {duration: reduce ? 0 : DURATION.backSwipeCancel, easing: EASE.interface}).onfinish = () => {
        shade.style.display = "none";
      };
    };

    document.addEventListener("pointerdown", down);
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", end);
    document.addEventListener("pointercancel", end);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", end);
      document.removeEventListener("pointercancel", end);
    };
  }, [href, router]);

  return (
    // the page dragged past the right edge must not widen the document: a wider document is a viewport change,
    // which would cut the move back short
    <div className="relative flex flex-1 flex-col overflow-x-clip">
      <div ref={under} aria-hidden="true" className="fge-ground fixed inset-0" style={{display: "none", filter: "brightness(.8)"}} />
      <div ref={page} className="relative flex flex-1 flex-col" style={{touchAction: "pan-y"}} data-edge-swipe="">{children}</div>
    </div>
  );
}
