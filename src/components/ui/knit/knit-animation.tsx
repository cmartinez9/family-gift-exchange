"use client";

import {useLayoutEffect, useRef, type ComponentProps} from "react";

function release(word: SVGSVGElement | null) {
  if (!word || typeof word.getAnimations !== "function") return;
  const animations = word.getAnimations({subtree: true});
  if (animations.length && animations.every(animation => animation.playState === "finished")) {
    word.setAttribute("data-knitted", "");
  }
}

/** Release the word's retained effects together, after its last stitch has settled. */
export function KnitAnimation(props: ComponentProps<"svg">) {
  const word = useRef<SVGSVGElement>(null);
  // Server-rendered knitting may already have finished before hydration attaches the event handler.
  useLayoutEffect(() => release(word.current), []);
  return <svg {...props} ref={word} onAnimationEnd={event => {
    // The last pop ends last; scanning every stitch's two end events makes cleanup quadratic.
    if (event.target === event.currentTarget.lastElementChild && event.animationName === "fge-stitch-pop") {
      release(event.currentTarget);
    }
  }} />;
}
