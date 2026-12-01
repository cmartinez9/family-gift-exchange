import type {CSSProperties, ElementType} from "react";
import {canStitch, stitchHeight, textBitmap} from "./knit";
import {KnitSvg, KnittingSvg} from "./knit-svg";
import {cn} from "../cn";

/** Cell sizes the design uses for stitched words. */
export const STITCH_CELL = {
  homeCountdown: 10.5,
  greeting: 10,
  revealedName: 11.5,
  personPage: 7.5,
  pass: 6.4,
  today: 8.5,
} as const;

/** The widest a stitched word may be: the 350px column. */
const COLUMN = 350;

/** The cell size that keeps a stitched word inside the column, never larger than the design's. */
export function fitCell(text: string, cell: number) {
  if (!canStitch(text)) return cell;
  const columns = textBitmap(text)[0]?.length ?? 1;
  return Math.min(cell, Math.floor((COLUMN / columns) * 10) / 10);
}

export type StitchedTextProps = {
  /** The word. It is upper-cased for stitching; screen readers get it as written. */
  text: string;
  cell: number;
  /** Yarn white on red or pine only. Never ink, never on a yarn-white or gold card. */
  color?: string;
  /**
   * Knit the word in, one stitch every `stepMs`, bottom row first, alternating direction.
   * See design/DESIGN.md#motion for reduced motion and screen-arrival suppression.
   */
  knit?: boolean;
  stepMs?: number;
  delayMs?: number;
  as?: ElementType;
  className?: string;
  id?: string;
};

/**
 * A stitched word: names, numbers and moments only. The SVG is hidden from assistive technology and
 * the real text sits beside it, visually hidden, so the word reads, copies and finds like text.
 * A word with a letter the alphabet has not drawn yet falls back to plain heavy Rubik at the same height.
 */
export function StitchedText({
  text, cell, color = "var(--color-yarn-white)", knit = false, stepMs = 6, delayMs = 0, as: Tag = "span", className, id,
}: StitchedTextProps) {
  if (!canStitch(text)) {
    const height = 9 * stitchHeight(cell);
    return (
      <Tag id={id} className={cn("fge-stitched-fallback block font-extrabold uppercase", className)}
        style={{fontSize: height * 0.86, lineHeight: `${height}px`, color, letterSpacing: "0.06em"}} data-stitched="fallback">
        {text}
      </Tag>
    );
  }
  const bitmap = textBitmap(text);
  const colors = {"#": color};
  return (
    <Tag id={id} className={cn("fge-stitched inline-block", className)} data-stitched={knit ? "knit" : "static"}>
      <span className="sr-only">{text}</span>
      {knit
        ? <KnittingSvg bitmap={bitmap} cell={cell} colors={colors} className="fge-knit"
          style={{"--knit-step": `${stepMs}ms`, "--knit-delay": `${delayMs}ms`} as CSSProperties} />
        : <KnitSvg bitmap={bitmap} cell={cell} colors={colors} />}
    </Tag>
  );
}

/**
 * A person's name stitched big, to read at arm's length ("Hand this phone to ROSA"). A long name wraps between
 * its words, never inside one, and a word wider than the column shrinks to fit it. A name with a letter the
 * alphabet has not drawn yet is shown as the reveal shows one: heavy Rubik at the title size, wrapping between words.
 */
export function StitchedName({text, cell, knit = false, className}: {text: string; cell: number; knit?: boolean; className?: string}) {
  const fit = "max-w-full [&>svg]:h-auto [&>svg]:max-w-full";
  if (!canStitch(text)) {
    return <span className={cn("block max-w-full text-center text-title font-extrabold uppercase", className)} data-stitched="fallback">{text}</span>;
  }
  const words = text.trim().split(/\s+/);
  if (words.length === 1) return <StitchedText text={text} cell={cell} knit={knit} className={cn(fit, className)} />;
  return (
    <span className={cn("flex max-w-full flex-wrap items-end justify-center", className)} data-stitched-name=""
      style={{columnGap: round(cell * 4), rowGap: round(cell * 1.5)}}>
      <span className="sr-only">{text}</span>
      {words.map((word, index) => (
        <span key={index} aria-hidden="true" className="flex max-w-full">
          <StitchedText text={word} cell={cell} knit={knit} delayMs={index * 120} className={fit} />
        </span>
      ))}
    </span>
  );
}

const round = (value: number) => Math.round(value * 10) / 10;
