"use client";

import {useSyncExternalStore} from "react";

/** The two home-screen guides. Anything that is not Android gets the iPhone's. */
export type Phone = "iphone" | "android";

export function detectPhone(agent: string): Phone {
  return /android/i.test(agent) ? "android" : "iphone";
}

/**
 * Apps that open links in their own browser, which cannot put a page on the home screen: Facebook, Messenger,
 * Instagram, WhatsApp, LINE, Snapchat, TikTok, Pinterest, LinkedIn and the Google app. Mail and Messages use the
 * system's Safari view, which no page can tell apart from Safari; the guide's "Not in Safari?" covers those.
 */
export function inAppBrowser(agent: string): boolean {
  return /FBAN|FBAV|FB_IAB|FBIOS|Messenger|Instagram|WhatsApp|\bLine\/|Snapchat|TikTok|musical_ly|BytedanceWebview|Pinterest|LinkedInApp|GSA\//i
    .test(agent);
}

/** Opened from the home-screen icon rather than a browser tab. */
export function isStandalone(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches
    || (navigator as Navigator & {standalone?: boolean}).standalone === true;
}

function subscribe(listener: () => void) {
  const media = window.matchMedia("(display-mode: standalone)");
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

/**
 * Whether the app is running from its home-screen icon. `assumed` is what the server render and hydration see,
 * before the phone can be asked: true keeps a home-screen prompt from flashing in an app that is already installed.
 */
export function useStandalone(assumed: boolean): boolean {
  return useSyncExternalStore(subscribe, isStandalone, () => assumed);
}

const noChange = () => () => {};

/** The phone and browser in hand, read once on the client; the server and hydration see an iPhone in Safari. */
export function useBrowser(): {phone: Phone; inApp: boolean} {
  const agent = useSyncExternalStore(noChange, () => navigator.userAgent, () => "");
  return {phone: detectPhone(agent), inApp: inAppBrowser(agent)};
}
