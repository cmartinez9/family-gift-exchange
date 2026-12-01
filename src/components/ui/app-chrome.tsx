"use client";

import {useEffect, useRef, type RefObject} from "react";
import {useRouter} from "@/i18n/navigation";
import {cn} from "./cn";
import {TabBarHost, type TabKey} from "./tab-bar";
import {ToastHost} from "./toast";
import {StatusWool} from "./status-wool";

/**
 * The parts of the shell that persist across pages: the status bar's edge, the tab bar (shown by tab roots)
 * and the one toast. Rendered once by the shared layout.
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
 * Full-screen dialogs need their own edge in the top layer; pass their scroller so page scrolling cannot
 * trigger the dialog's fade. See design/DESIGN.md#layout for the status-bar treatment.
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
    style={scrollRef ? {viewTransitionName: "none"} : undefined}>
    <div className="fge-status-material"><StatusWool /></div>
    <div className="fge-status-fade"><div className="fge-wool-paint"><StatusWool /></div></div>
  </div>;
}
