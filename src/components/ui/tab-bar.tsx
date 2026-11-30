"use client";

import {useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore} from "react";
import {cn} from "./cn";
import {Icon, type IconName} from "./icon";
import {haptic} from "./motion/haptic";
import {AppLink} from "./navigation";

export type TabKey = "home" | "list" | "family";
export type TabItem = {key: TabKey; href: string; label: string; icon: IconName};

const ICONS: Readonly<Record<TabKey, IconName>> = {home: "home", list: "list", family: "family"};

/**
 * The floating pill tab bar: Home, My list, Family. An oxblood material over the wool (ui.css), 72px, 16px
 * from each side and 26px from the bottom; the active tab sits in a cream lens that springs across in 340ms.
 * Tabs crossfade.
 * At the largest text size (the phone under 300 CSS pixels wide) each icon stacks over its label, the
 * labels step down to 14px, as iOS keeps its own tab labels from growing, and each tab is as wide as its
 * word, so the lens always holds the whole word in either language.
 */
export function TabBar({items, active, label}: {items: readonly TabItem[]; active: TabKey | null; label: string}) {
  const bar = useRef<HTMLElement>(null);
  const [pill, setPill] = useState<{x: number; width: number} | null>(null);
  const [ready, setReady] = useState(false);
  const [pressed, setPressed] = useState<TabKey | null>(null);
  const shown = pressed ?? active;

  useLayoutEffect(() => {
    const measure = () => {
      const tab = bar.current?.querySelector<HTMLElement>(`[data-tab="${shown}"]`);
      // hidden on a screen without tabs: keep the pill where it was until the bar is back
      if (tab && !tab.offsetWidth) return;
      setPill(tab ? {x: tab.offsetLeft, width: tab.offsetWidth} : null);
    };
    measure();
    // the bar is hidden on screens without tabs (ui.css), so it measures again when it shows
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    if (bar.current) resize?.observe(bar.current);
    window.addEventListener("resize", measure);
    return () => {
      resize?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [shown, items]);

  useEffect(() => {
    // the first position is placed, not sprung
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the route caught up with the press
    setPressed(null);
  }, [active]);

  return (
    <nav ref={bar} aria-label={label} data-ready={ready}
      className="fge-tabbar fixed inset-x-4 bottom-[calc(26px+var(--safe-bottom))] z-30 mx-auto flex h-[72px] max-w-[448px] items-center gap-1 rounded-[36px] p-2 max-[299px]:inset-x-2 max-[299px]:h-[88px] max-[299px]:gap-0 max-[299px]:rounded-[44px] max-[299px]:px-1">
      <span aria-hidden="true" className="fge-tab-pill absolute top-2 left-0 h-14 rounded-[28px] bg-yarn-white max-[299px]:h-[72px] max-[299px]:rounded-[36px]"
        style={pill ? {width: pill.width, transform: `translateX(${pill.x}px)`} : {opacity: 0}} />
      {items.map((item) => {
        const on = item.key === shown;
        return (
          <AppLink key={item.key} href={item.href} transition="tab" data-tab={item.key} aria-current={item.key === active ? "page" : undefined}
            onClick={() => {
              if (item.key === active) return;
              haptic("soft");
              setPressed(item.key);
            }}
            className={cn("fge-tab relative flex h-14 min-w-0 flex-1 items-center justify-center gap-2 rounded-[28px] text-tab",
              "max-[299px]:h-[72px] max-[299px]:min-w-fit max-[299px]:flex-auto max-[299px]:flex-col max-[299px]:gap-0.5 max-[299px]:rounded-[36px]",
              on ? "font-semibold text-oxblood" : "text-yarn-white")}>
            <Icon name={item.icon} size={22} strokeWidth={2.3} />
            <span className="truncate max-[299px]:overflow-visible max-[299px]:text-[14px] max-[299px]:leading-[18px]">{item.label}</span>
          </AppLink>
        );
      })}
    </nav>
  );
}

// ---------------- the tab bar lives in the shared layout; tab roots ask for it ----------------

type TabRequest = {owner: symbol; active: TabKey; hrefs?: Partial<Record<TabKey, string>>};
let request: TabRequest | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * Rendered by the three tab roots (Home, My list, Family). Shows the persistent tab bar with this tab
 * active, and keeps the screen's content clear of it. Pushed pages render no TabRoot and the bar goes.
 */
export function TabRoot({active, hrefs}: {active: TabKey; hrefs?: Partial<Record<TabKey, string>>}) {
  const hrefKey = JSON.stringify(hrefs ?? {});
  useEffect(() => {
    const owner = Symbol(active);
    request = {owner, active, hrefs: JSON.parse(hrefKey) as TabRequest["hrefs"]};
    document.body.dataset.tabs = "on";
    emit();
    return () => {
      if (request?.owner !== owner) return;
      request = null;
      delete document.body.dataset.tabs;
      emit();
    };
  }, [active, hrefKey]);
  return null;
}

/**
 * The shared layout's tab bar: hidden until a tab root asks for it. Once shown it stays in the page, hidden by
 * ui.css on screens without tabs, because taking it out while a move between screens plays would cut the move
 * short; it keeps the last tab root's state until the next one asks.
 */
export function TabBarHost({label, tabs}: {label: string; tabs: Readonly<Record<TabKey, {label: string; href: string}>>}) {
  const asked = useSyncExternalStore(subscribe, () => request, () => null);
  const [last, setLast] = useState<TabRequest | null>(null);
  if (asked && asked !== last) setLast(asked);
  const current = asked ?? last;
  if (!current) return null;
  const items: TabItem[] = (Object.keys(ICONS) as TabKey[]).map((key) => ({
    key, icon: ICONS[key], label: tabs[key].label, href: current.hrefs?.[key] ?? tabs[key].href,
  }));
  return <TabBar items={items} active={current.active} label={label} />;
}
