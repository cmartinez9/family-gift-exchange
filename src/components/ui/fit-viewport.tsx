"use client";

import {useEffect} from "react";

export function FitViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || !matchMedia("(pointer: coarse)").matches) return;
    const root = document.documentElement;
    let field: HTMLInputElement | null = null;
    let fullHeight = viewport.height;
    let layoutWidth = window.innerWidth;
    let shrunk = false;

    const restore = () => {
      root.removeAttribute("data-fit-viewport");
      root.style.removeProperty("--fit-viewport-height");
      root.style.removeProperty("--fit-viewport-top");
    };
    const update = () => {
      const active = document.activeElement;
      if (!(active instanceof HTMLInputElement) || !active.closest("main[data-fit]")) {
        field = null;
        shrunk = false;
        restore();
        return;
      }
      if (active !== field || window.innerWidth !== layoutWidth) {
        if (active !== field) shrunk = false;
        field = active;
        layoutWidth = window.innerWidth;
        fullHeight = window.innerHeight;
      }
      if (viewport.height < fullHeight - 1) shrunk = true;
      if (shrunk && viewport.height >= fullHeight - 1) {
        restore();
        return;
      }
      root.style.setProperty("--fit-viewport-height", `${viewport.height}px`);
      root.style.setProperty("--fit-viewport-top", `${viewport.offsetTop}px`);
      root.setAttribute("data-fit-viewport", "");
      active.scrollIntoView({block: "nearest", inline: "nearest"});
      window.scrollTo(0, 0);
    };
    const onBlur = () => queueMicrotask(update);

    document.addEventListener("focusin", update);
    document.addEventListener("focusout", onBlur);
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    window.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    update();
    return () => {
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", onBlur);
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      restore();
    };
  }, []);
  return null;
}
