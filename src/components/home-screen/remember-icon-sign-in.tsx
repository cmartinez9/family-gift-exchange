"use client";

import {useEffect} from "react";
import {usePathname, useRouter} from "next/navigation";
import {rememberIconSignIn} from "./actions";
import {isStandalone} from "./install-state";

let stored = false;

/**
 * Opened from the home-screen icon, tells the server once that this session runs there (after a sign-in, too),
 * so Home stops asking to put the app on the home screen. Nothing happens in a browser tab.
 */
export function RememberIconSignIn() {
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    if (stored || !isStandalone()) return;
    let live = true;
    rememberIconSignIn().then((result) => {
      if (result === "signedOut") return;
      stored = true;
      // Home's "Finish setting up" card ticks its home-screen row, or goes away
      if (result === "changed" && live && /^\/[a-z]{2}\/?$/.test(pathname)) router.refresh();
    }).catch(() => {});
    return () => {
      live = false;
    };
  }, [pathname, router]);
  return null;
}
