"use client";

import {useEffect} from "react";
import {useRouter} from "@/i18n/navigation";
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

/** The ground behind the status bar, fading into the page under it (ui.css, .fge-status-edge). */
export function StatusEdge() {
  return <div aria-hidden="true" className="fge-status-edge" />;
}
