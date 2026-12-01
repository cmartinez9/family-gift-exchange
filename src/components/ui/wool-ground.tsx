"use client";

import {useLayoutEffect, useRef} from "react";

export function WoolGround() {
  const paint = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = document.documentElement;
    let width = 0;
    let height = 0;
    const measure = () => {
      const next = paint.current?.offsetHeight ?? window.innerHeight;
      height = width === window.innerWidth ? Math.max(height, next) : next;
      width = window.innerWidth;
      root.style.setProperty("--wool-height", `${height}px`);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("resize", measure);
      root.style.removeProperty("--wool-height");
    };
  }, []);
  return <div ref={paint} aria-hidden="true" className="fge-wool-backdrop" />;
}
