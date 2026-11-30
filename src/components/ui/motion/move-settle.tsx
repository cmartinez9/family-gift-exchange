"use client";

import {useEffect, useLayoutEffect} from "react";
import {holdArrivals, listenForMoves, settleMove} from "./page-motion";

/**
 * Rendered by every Screen; it draws nothing. When the screen arrives by a move, its cards and stitched words
 * come with it instead of arriving again once the page has moved, and the move is cleared once it has played.
 */
export function MoveSettle() {
  // before the screen's first frame, so an entrance that will not play never starts; the screen it replaced
  // has already left the page
  useLayoutEffect(() => {
    holdArrivals(document.body);
  }, []);
  useEffect(() => {
    listenForMoves();
    settleMove();
  }, []);
  return null;
}
