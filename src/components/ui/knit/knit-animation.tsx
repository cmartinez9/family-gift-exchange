"use client";

import {useLayoutEffect, useRef, type ComponentProps} from "react";

function release(word: SVGSVGElement | null) {
  if (!word) return;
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
  return <svg {...props} ref={word} onAnimationEnd={event => release(event.currentTarget)} />;
}
