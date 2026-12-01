"use client";

import {useState, type ReactNode} from "react";
import {Card, OnlyYou, stackRow, stackWords} from "@/components/ui/card";
import {cn} from "@/components/ui/cn";
import {Icon, type IconName} from "@/components/ui/icon";
import {FairIsleBand} from "@/components/ui/knit/knit-svg";
import {KnitMotif, Snowflake} from "@/components/ui/knit/knit-motif";
import {fitCell, STITCH_CELL, StitchedText} from "@/components/ui/knit/stitched-text";
import {PageTitle} from "@/components/ui/page-header";
import {Screen} from "@/components/ui/screen";
import {WelcomeSteps} from "../sign-in/get-in";

/**
 * Your person, in onboarding: the reveal, or the name again when the gift was opened before this visit. Which
 * one is settled when the step opens: opening the gift refreshes the page underneath, and the reveal plays on.
 */
export function WelcomePerson({opened, reveal, ...words}: {
  /** The person's name when the gift was already open. */
  opened: string | null; reveal: ReactNode; lead: string; onlyYou: string; next: ReactNode;
}) {
  const [name] = useState(opened);
  return name ? <PersonOpened name={name} {...words} /> : reveal;
}

/**
 * Onboarding's person step, coming back to it once the gift is open (a reload, or back from Your sizes): the
 * name as the reveal left it, on pine, and the one way on. Their whole page waits on Home.
 */
export function PersonOpened({name, lead, onlyYou, next}: {name: string; lead: string; onlyYou: string; next: ReactNode}) {
  return (
    <Screen ground="pine" actions={next}>
      <WelcomeSteps step={2} />
      <div className="flex flex-1 flex-col items-center justify-center gap-5 px-edge py-6 text-center" data-person-opened="">
        <div aria-hidden="true" className="flex gap-[70px]"><Snowflake cell={5} /><Snowflake cell={5} /></div>
        <h1 className="flex flex-col items-center gap-5">
          <span className="text-section font-bold">{lead}</span>{" "}
          <StitchedText text={name} cell={fitCell(name, STITCH_CELL.revealedName)}
            className="max-w-full [&>svg]:h-auto [&>svg]:max-h-24 [&>svg]:max-w-full" />
        </h1>
        <OnlyYou>{onlyYou}</OnlyYou>
      </div>
      <div aria-hidden="true" className="pb-2"><FairIsleBand kind="flake" cell={5} /></div>
    </Screen>
  );
}

function Line({icon, children}: {icon: IconName; children: ReactNode}) {
  return (
    <p className={cn("flex items-start gap-3 text-body", stackRow)}>
      <Icon name={icon} size={24} strokeWidth={2.3} className="mt-px text-ink" />
      <span className={stackWords}>{children}</span>
    </p>
  );
}

/**
 * Onboarding's person step before names are drawn: the step is there, said plainly, with how the person will
 * hear about it, and the way on. The gift waits wrapped.
 */
export function PersonLater({title, lead, when, lockScreen, next}: {
  title: string; lead: string; when: string; lockScreen: string; next: ReactNode;
}) {
  return (
    <Screen actions={next}>
      <WelcomeSteps step={2} waitingStep={2} />
      {/* the wrapped gift gives way on a short screen, so the words and the way on fit without scrolling */}
      <div aria-hidden="true" className="flex justify-center pt-6 [@media(max-height:700px)]:hidden"><KnitMotif name="gift" cell={7} /></div>
      <PageTitle title={title} lead={lead} className="pt-5" />
      <div className="px-edge pt-5 pb-4">
        <Card className="gap-3 text-ink" data-person-later="">
          <Line icon="bell">{when}</Line>
          <Line icon="phone">{lockScreen}</Line>
        </Card>
      </div>
    </Screen>
  );
}
