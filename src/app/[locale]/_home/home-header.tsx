"use client";

import {useLayoutEffect, useRef, type ReactNode} from "react";

/**
 * Shares the measured header height with scroll padding in tokens.css so focused cards stay visible.
 * The scroll-away policy lives in design/DESIGN.md#layout; falling back clears the shared height.
 */
export function HomeHeader({children}: {children: ReactNode}) {
  const header = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = header.current;
    if (!element) return;
    const root = document.documentElement;
    const measure = () => {
      const shell = getComputedStyle(document.body);
      // cards still show through the tab bar's soft edge as they pass, so it counts as room for them
      const fade = parseFloat(getComputedStyle(root).getPropertyValue("--space-tab-bar-fade")) || 0;
      const clearance = parseFloat(shell.paddingTop) + parseFloat(shell.paddingBottom) - fade;
      const height = element.offsetHeight;
      const cardRoom = window.innerHeight - height - clearance;
      const scrollAway = cardRoom < window.innerHeight * 0.4;
      element.style.position = scrollAway ? "static" : "";
      if (scrollAway) root.style.removeProperty("--home-header-height");
      else root.style.setProperty("--home-header-height", `${height}px`);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener("resize", measure);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      element.style.removeProperty("position");
      root.style.removeProperty("--home-header-height");
    };
  }, []);
  return (
    <div ref={header} data-home-header=""
      className="sticky top-(--safe-top) z-20 bg-sweater-red max-[299px]:static [@media(max-height:479px)]:static">
      {children}
    </div>
  );
}
