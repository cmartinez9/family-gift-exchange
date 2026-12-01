"use client";

import {useEffect, useLayoutEffect} from "react";
import {usePathname, useSearchParams} from "next/navigation";
import {commitMove, holdArrivals, listenForMoves, settleMove} from "./page-motion";

/**
 * Rendered by every Screen; it draws nothing. When the screen arrives by a move, its cards and stitched words
 * come with it instead of arriving again once the page has moved, and the move is cleared once it has played.
 */
export function MoveSettle() {
  const pathname = usePathname();
  const search = useSearchParams()?.toString();
  // before the screen's first frame, so an entrance that will not play never starts; the screen it replaced
  // has already left the page
  useLayoutEffect(() => {
    holdArrivals(document.body);
    commitMove();
  }, [pathname, search]);
  useEffect(() => {
    listenForMoves();
    settleMove();
  }, [pathname, search]);
  return null;
}
