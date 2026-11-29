"use client";

import {useLayoutEffect, useRef, type ReactNode} from "react";

/**
 * Home's countdown and its band, held at the top while the cards scroll under them. It is a static
 * header only where there is room for one: at the largest text size and on a phone turned sideways it
 * scrolls away with the page, so the cards keep the screen. Its height is shared with the page's
 * scroll padding (tokens.css), so whatever takes focus scrolls into view below it rather than behind it.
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
      className="sticky top-(--safe-top) z-20 bg-sweater-red before:absolute before:inset-x-0 before:bottom-full before:h-(--safe-top) before:bg-sweater-red max-[299px]:static [@media(max-height:479px)]:static">
      {children}
    </div>
  );
}
