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
      const clearance = parseFloat(shell.paddingTop) + parseFloat(shell.paddingBottom);
      const height = element.offsetHeight;
      const cardRoom = window.innerHeight - height - clearance;
      const scrollAway = cardRoom < window.innerHeight * 0.4;
      element.style.position = scrollAway ? "static" : "";
      element.style.zIndex = scrollAway ? "auto" : "";
      // scrolling away, nothing passes under it, so it needs no wool of its own (ui.css, .fge-home-header)
      element.toggleAttribute("data-scroll-away", scrollAway);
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
      element.style.removeProperty("z-index");
      element.removeAttribute("data-scroll-away");
      root.style.removeProperty("--home-header-height");
    };
  }, []);
  return (
    <div ref={header} data-home-header=""
      className="fge-home-header sticky top-(--safe-top) z-20 max-[299px]:static max-[299px]:z-auto [@media(max-height:479px)]:static [@media(max-height:479px)]:z-auto">
      {children}
    </div>
  );
}
