import {Suspense, ViewTransition, type ReactNode} from "react";
import {TrailMark} from "./back-trail";
import {cn} from "./cn";
import {FitViewport} from "./fit-viewport";
import {EdgeSwipeBack} from "./motion/edge-swipe";
import {PineTheme} from "./pine-theme";
import {TabRoot, type TabKey} from "./tab-bar";

// enter and exit classes per navigation type; see ui.css
const ENTER = {"fge-push": "fge-push-in", "fge-back": "fge-back-in", "fge-tab": "fge-tab-in", default: "none"};
const EXIT = {"fge-push": "fge-push-out", "fge-back": "fge-back-out", "fge-tab": "fge-tab-out", default: "none"};

/**
 * On a `fit` screen, what steps aside while a field is typed into on a touch phone, where the keyboard takes
 * the lower half: the knitted picture, the lead, a secondary link. The title, the fields and the main button stay.
 */
export const hideWhileTyping = "pointer-coarse:[main:has(input:focus)_&]:hidden";

/**
 * The page container. Every screen is one phone column on its ground:
 * red on almost every screen, pine only for what only you may see. A pine screen is pine to its edges: the
 * page behind and around the column (tokens.css) and the browser's bars follow it.
 *
 * - `tab` marks a tab root (Home, My list, Family): the shared tab bar shows, and the content stays clear of it.
 *   Flex sizing lets the body shell (tokens.css) reserve banner space without a second viewport minimum.
 * - `back` marks a pushed page and supplies the fallback destination for its edge swipe; back-trail
 *   resolves the destination shared with BackRow.
 * - `name` is what a back row on the next screen calls this one: "Home", "Ana’s list". A screen without one
 *   is never named as a back destination; pages pushed from it keep their own parent. See the entry-screen
 *   and one-shot form policy in design/DESIGN.md#navigation before adding a name to a form.
 * - `actions` sit 34px above the bottom, over the home indicator; toasts float above them. At the largest
 *   text size they follow the content instead, so they never cover half the screen.
 * - `fit` marks a short form laid out to fit one phone screen (the organizer's start): a `.fge-fit-art` picture
 *   takes whatever height the words, fields and actions leave, and the actions are never a bar over the form.
 *   They sit at the bottom when everything fits and follow the form when it cannot (a small phone, Spanish, the
 *   largest text size), so no card is ever cut off under them. While a field is typed into on a touch phone,
 *   the art and anything with `hideWhileTyping` step aside. FitViewport sizes and locks the page to the visual
 *   viewport, keeps root scrolling at the top, and releases it on blur, keyboard closure or unmount. The actions
 *   stay visible; content scrolls within the remaining room only when needed. Safari keyboard panning and safe
 *   areas still need a final check on a real iPhone, in Safari and from the home screen.
 *
 * Navigations tagged push, back or tab (see AppLink) animate this container as a view transition.
 */
export function Screen({ground = "red", tab, tabHrefs, back, name, fit = false, actions, children, className, label}: {
  ground?: "red" | "pine";
  tab?: TabKey;
  tabHrefs?: Partial<Record<TabKey, string>>;
  back?: string;
  name?: string;
  fit?: boolean;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** The main landmark's name, when the page has no h1. */
  label?: string;
}) {
  const page = (
    <main aria-label={label} data-ground={ground} data-screen={tab ? "tab" : back ? "push" : "root"} data-fit={fit ? "" : undefined}
      className={cn("fge-screen relative flex flex-1 flex-col text-snow-white",
        ground === "pine" ? "bg-pine" : "bg-sweater-red", className)}>
      {tab && <TabRoot active={tab} hrefs={tabHrefs} />}
      <Suspense fallback={null}><TrailMark kind={tab ? "tab" : back ? "push" : "root"} name={name} /></Suspense>
      {ground === "pine" && <PineTheme />}
      {fit && <FitViewport />}
      <div data-screen-body="" className="flex flex-1 flex-col">{children}</div>
      {actions && (
        <div data-actions="" className={cn("z-10 flex flex-col gap-2 px-edge pt-4 pb-[34px]",
          fit ? "pointer-coarse:[main:has(input:focus)>&]:pt-3 pointer-coarse:[main:has(input:focus)>&]:pb-4" : "sticky bottom-0 max-[299px]:static",
          ground === "pine" ? "bg-pine" : "bg-sweater-red")}>
          {actions}
        </div>
      )}
    </main>
  );
  return (
    <ViewTransition enter={ENTER} exit={EXIT} default="none">
      {back ? <EdgeSwipeBack href={back}>{page}</EdgeSwipeBack> : page}
    </ViewTransition>
  );
}
