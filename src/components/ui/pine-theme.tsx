"use client";

import {useEffect} from "react";

// the top of the pine wool (tokens.css, --wool-pine-top)
const PINE = "#135C3E";
let shown = 0;
let before: string | null = null;

/**
 * While a pine screen is up, the browser's own bars are pine too, so a screen only you may see never shows
 * the red ground at its edges. The page behind the column follows the same rule in tokens.css.
 */
export function PineTheme() {
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) return;
    if (shown++ === 0) before = meta.content;
    meta.content = PINE;
    return () => {
      if (--shown === 0 && before !== null) meta.content = before;
    };
  }, []);
  return null;
}
