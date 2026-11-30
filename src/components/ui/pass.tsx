import type {ReactNode} from "react";
import {Card} from "./card";
import {cn} from "./cn";
import {Icon} from "./icon";
import {STITCH_CELL, StitchedText} from "./knit/stitched-text";
import {AppLink} from "./navigation";

/**
 * The pass: your person, a pine card kept at the top of Home and Family, the way a boarding pass stays
 * on top in a wallet. The name stays knitted; the card says "Only you can see this" and the budget.
 * With `href` the whole card opens your person's page, growing into it; back closes the page into the card again.
 */
export function Pass({name, lead, onlyYou, budget, href, openLabel}: {
  name: string;
  /** "You're giving to" */
  lead: string;
  /** "Only you can see this" */
  onlyYou: string;
  /** "$50" */
  budget?: string;
  href?: string;
  /** Read after the name when the pass is a link: "Open Beto's page". */
  openLabel?: string;
}) {
  const body: ReactNode = (
    <>
      {/* a long name scales its stitches down to the room beside the disc, so it never runs off the card */}
      <span className="flex items-start justify-between gap-x-3 max-[299px]:flex-wrap max-[299px]:gap-y-3">
        <span className="flex min-w-0 flex-col gap-2.5 max-[299px]:max-w-full max-[299px]:basis-full">
          <span className="text-body font-semibold text-pale-pine">{lead}</span>
          <StitchedText text={name} cell={STITCH_CELL.pass} className="max-w-full [&>svg]:h-auto [&>svg]:max-w-full" />
        </span>
        {href && (
          <span aria-hidden="true" className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-snow-white text-pine max-[299px]:ml-auto">
            <Icon name="chevron" size={24} strokeWidth={2.6} />
          </span>
        )}
      </span>
      <span className="mt-3.5 flex flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-body font-semibold whitespace-nowrap max-[299px]:max-w-full max-[299px]:whitespace-normal">
          <Icon name="lock" size={20} strokeWidth={2.3} />{onlyYou}
        </span>
        {budget && (
          <span className="flex items-center gap-1.5 text-body font-semibold whitespace-nowrap text-pale-pine">
            <Icon name="tag" size={20} strokeWidth={2.3} />{budget}
          </span>
        )}
      </span>
      {href && openLabel && <span className="sr-only">{openLabel}</span>}
    </>
  );
  if (!href) return <Card tone="mine" data-pass="">{body}</Card>;
  return (
    // never prefetched: opening your person is something you choose to do
    <AppLink href={href} transition="open" prefetch={false} className={cn("fge-press block rounded-card")} data-pass="">
      <Card tone="mine" as="span">{body}</Card>
    </AppLink>
  );
}
