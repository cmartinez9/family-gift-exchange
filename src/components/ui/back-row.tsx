"use client";

import {Suspense, type ReactNode} from "react";
import {useBack} from "./back-trail";
import {cn} from "./cn";
import {Icon} from "./icon";
import {AppLink} from "./navigation";

type BackRowProps = {
  /** The parent: where back goes when the person did not come here from another screen of the app. */
  href: string;
  /** The parent's name: "Family". */
  parent: string;
  /** Read before the screen's name: "Back to". */
  backLabel?: string;
  right?: ReactNode;
  /** On a light ground (a full-screen yarn-white page). */
  dark?: boolean;
  /** In a flow with a step bar, back goes to the step before, with the step move instead of back's slide. */
  step?: boolean;
};

/**
 * The back row of a pushed page: a 48px disc and the name of the screen back goes to, and optionally a
 * text link on the right, like an iOS navigation bar item ("Something wrong?"). Destination policy is
 * shared with edge swipes through back-trail; see design/DESIGN.md#navigation.
 */
export function BackRow(props: BackRowProps) {
  return <Suspense fallback={<BackRowView {...props} />}><FollowedBackRow {...props} /></Suspense>;
}

function FollowedBackRow(props: BackRowProps) {
  const back = useBack({href: props.href, label: props.parent});
  return <BackRowView {...props} href={back.href} parent={back.label} />;
}

function BackRowView({href, parent, backLabel, right, dark = false, step = false}: BackRowProps) {
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-x-2 px-4 pt-2 max-[299px]:px-2", dark ? "text-ink" : "text-snow-white")} data-back-row="">
      <AppLink href={href} transition={step ? "step-back" : "back"} className="fge-press inline-flex min-h-12 items-center gap-2.5 rounded-pill pr-2 max-[299px]:gap-2 max-[299px]:pr-0">
        <span aria-hidden="true" className={cn("inline-flex size-12 items-center justify-center rounded-full", dark ? "bg-card-track" : "material-on-ground")}>
          <Icon name="back" size={24} strokeWidth={2.5} />
        </span>
        <span className="text-body font-semibold">{backLabel && <span className="sr-only">{backLabel} </span>}{parent}</span>
      </AppLink>
      {right}
    </div>
  );
}
