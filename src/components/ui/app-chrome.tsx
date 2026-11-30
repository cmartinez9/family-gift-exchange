"use client";

import {useEffect, useRef, type RefObject} from "react";
import {useRouter} from "@/i18n/navigation";
import {cn} from "./cn";
import {TabBarHost, type TabKey} from "./tab-bar";
import {ToastHost} from "./toast";

/**
 * The parts of the shell that persist across pages: the status bar's edge, the tab bar (shown by tab roots)
 * and the one toast. Rendered once by the shared layout.
 *
 * The status bar's edge is the ground behind the clock and the Dynamic Island, fading into the page under
 * them, so whatever scrolls up passes under the ground instead of under the clock.
 */
export function AppChrome({tabsLabel, tabs, undoLabel}: {
  tabsLabel: string;
  tabs: Readonly<Record<TabKey, {label: string; href: string}>>;
  undoLabel: string;
}) {
  const router = useRouter();
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [router]);

  return (
    <>
      <StatusEdge />
      <TabBarHost label={tabsLabel} tabs={tabs} />
      <ToastHost undoLabel={undoLabel} />
    </>
  );
}

/**
 * The ground behind the status bar (ui.css, .fge-status-edge). It marks when the page has scrolled, so its
 * soft fade under the status bar shows only then and every first row is crisp at rest.
 */
export function StatusEdge({scrollRef, className}: {scrollRef?: RefObject<HTMLElement | null>; className?: string}) {
  const edge = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const scroller = scrollRef?.current;
    const target = scroller ?? window;
    const mark = () => edge.current?.toggleAttribute("data-scrolled", (scroller ? scroller.scrollTop : window.scrollY) > 0);
    mark();
    target.addEventListener("scroll", mark, {passive: true});
    return () => target.removeEventListener("scroll", mark);
  }, [scrollRef]);
  return <div ref={edge} aria-hidden="true" className={cn("fge-status-edge", className)}
    style={scrollRef ? {viewTransitionName: "none"} : undefined} />;
}
