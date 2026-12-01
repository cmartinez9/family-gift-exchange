import {Suspense, ViewTransition, type ReactNode} from "react";
import {TrailMark} from "./back-trail";
import {cn} from "./cn";
import {FitViewport} from "./fit-viewport";
import {EdgeSwipeBack} from "./motion/edge-swipe";
import {MoveSettle} from "./motion/move-settle";
import {PineTheme} from "./pine-theme";
import {TabRoot, type TabKey} from "./tab-bar";

/**
 * On a `fit` screen, what steps aside while a field is typed into on a touch phone, where the keyboard takes
 * the lower half: the knitted picture, the lead, a secondary link. The title, the fields and the main button stay.
 */
export const hideWhileTyping = "pointer-coarse:[main:has(input:focus)_&]:hidden";

/**
 * The page container. Every screen is one phone column on its wool ground (ui.css, .fge-ground):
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
 * - `actions` normally sit 34px above the bottom, over the home indicator, on the wool's low tone, which the content
 *   fades into above them (ui.css, .fge-actions); toasts float above them. At the largest text size they
 *   follow the content instead, so they never cover half the screen.
 * - `fit` opts into the short-form layout; use `.fge-fit-art` and `hideWhileTyping` for decoration that gives
 *   room to fields. See design/DESIGN.md#layout for keyboard viewport handling, action placement and the
 *   remaining real-iPhone verification.
 *
 * Every move between screens animates this container as a view transition: the screen arriving is .fge-in,
 * the one leaving .fge-out, and the move the person asked for (AppLink's `transition`, page-motion.ts) says
 * how ui.css draws them. Two screens rendered in turn by one component need their own `key` to move, and a
 * Screen must not sit inside another element (a form, a div): React only moves a view transition placed
 * before any DOM node. A form around the whole screen goes inside it, with its buttons naming it by `form`.
 */
export function Screen({ground = "red", tab, tabHrefs, back, name, fit = false, actions, children, className, label, lang}: {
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
  /** The screen's language, when it is not the page's (a relative's PIN, made in their key's language). */
  lang?: string;
}) {
  const page = (
    <main aria-label={label} lang={lang} data-ground={ground} data-screen={tab ? "tab" : back ? "push" : "root"} data-fit={fit ? "" : undefined}
      className={cn("fge-screen fge-ground relative flex flex-1 flex-col text-snow-white", className)}>
      {tab && <TabRoot active={tab} hrefs={tabHrefs} />}
      <Suspense fallback={null}><TrailMark kind={tab ? "tab" : back ? "push" : "root"} name={name} /></Suspense>
      {ground === "pine" && <PineTheme />}
      <Suspense fallback={null}><MoveSettle /></Suspense>
      {fit && <FitViewport />}
      <div data-screen-body="" className="flex flex-1 flex-col">{children}</div>
      {actions && (
        <div data-actions="" className={cn("fge-actions z-10 flex flex-col gap-2 px-edge pt-4 pb-[34px]",
          fit ? "relative pointer-coarse:[main:has(input:focus)>&]:pt-3 pointer-coarse:[main:has(input:focus)>&]:pb-4" : "sticky bottom-0 max-[299px]:static")}>
          <div aria-hidden="true" className="fge-actions-ground"><div className="fge-wool-paint" /></div>
          {actions}
        </div>
      )}
    </main>
  );
  return (
    <ViewTransition enter="fge-in" exit="fge-out" default="none">
      {back ? <EdgeSwipeBack href={back}>{page}</EdgeSwipeBack> : page}
    </ViewTransition>
  );
}
