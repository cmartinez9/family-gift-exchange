"use client";

import {useEffect, useRef} from "react";
import {usePathname, useRouter} from "next/navigation";
import {rememberIconSignIn} from "./actions";
import {isStandalone} from "./install-state";

/**
 * Opened from the home-screen icon, tells the server once that this session runs there (after a sign-in, too),
 * so Home stops asking to put the app on the home screen. Nothing happens in a browser tab.
 */
export function RememberIconSignIn({sessionId}: {sessionId: string | null}) {
  const stored = useRef(new Set<string>());
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    const recorded = stored.current;
    if (!sessionId || recorded.has(sessionId) || !isStandalone()) return;
    recorded.add(sessionId);
    let live = true;
    rememberIconSignIn().then((result) => {
      if (result === "signedOut") {
        recorded.delete(sessionId);
        return;
      }
      // Home's "Finish setting up" card ticks its home-screen row, or goes away
      if (result === "changed" && live && /^\/[a-z]{2}\/?$/.test(pathname)) router.refresh();
    }).catch(() => { recorded.delete(sessionId); });
    return () => {
      live = false;
    };
  }, [sessionId, pathname, router]);
  return null;
}
