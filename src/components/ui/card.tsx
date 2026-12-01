import type {ComponentPropsWithoutRef, ElementType, ReactNode} from "react";
import {cn} from "./cn";
import {Icon} from "./icon";

/**
 * The yarn block. The colour says what the card is, and the words always say it too:
 * info (yarn white) for everything else, next (gold) for the one thing to do now — at most one per screen —,
 * mine (pine) for yours or only-you, taken (oat rose) for someone else is getting it.
 * A felted panel lifted off the wool (ui.css): lit along its top lip, with a soft shadow. No border, no edge band.
 */
export type CardTone = "info" | "next" | "mine" | "taken";

const PADDING = {
  card: {info: "p-5", next: "px-5 pt-[18px] pb-5", mine: "py-[18px] pr-[18px] pl-5", taken: "p-5"},
  item: {info: "p-4", next: "p-4", mine: "p-4", taken: "p-4"},
} as const;

/**
 * At the largest text size a card gives its words the width: 12px in from its sides.
 * A flush card keeps its own padding unless it sets its sides.
 */
const LARGEST = {card: "max-[299px]:px-3", item: "max-[299px]:px-3"} as const;

type CardProps<T extends ElementType> = {
  tone?: CardTone;
  /** "item" is a gift on a list; dimensions: design/DESIGN.md#the-felted-panel-card. */
  size?: "card" | "item";
  /** Drop the default padding (for grouped rows, which set their own). */
  flush?: boolean;
  as?: T;
  className?: string;
  children?: ReactNode;
} & Omit<ComponentPropsWithoutRef<T>, "as" | "className" | "children">;

export function Card<T extends ElementType = "div">({tone = "info", size = "card", flush = false, as, className, children, ...rest}: CardProps<T>) {
  const Tag: ElementType = as ?? "div";
  return (
    <Tag data-tone={tone} data-size={size} className={cn("fge-card", !flush && PADDING[size][tone], className,
      (!flush || /(^|\s)p[xl]-/.test(className ?? "")) && LARGEST[size])} {...rest}>
      {children}
    </Tag>
  );
}

/** A track: one step darker than its card. For notes, fields, chips and inner rows. */
export function Track({className, children}: {className?: string; children: ReactNode}) {
  return <div className={cn("fge-well flex flex-col rounded-track bg-[var(--track)] px-4 py-3", className)}>{children}</div>;
}

/** A note on a track, with the note icon. */
export function NoteTrack({children, className}: {children: ReactNode; className?: string}) {
  return (
    <div className={cn("fge-well flex min-h-12 items-center gap-2.5 rounded-[24px] bg-[var(--track)] px-3.5 py-2.5 text-body", stackRow, className)}>
      <Icon name="note" size={20} strokeWidth={2} />
      <p className={stackWords}>{children}</p>
    </div>
  );
}

/** Rows inside a card, iOS inset-grouped: a 1.5px line between rows. */
export function Rows({as: Tag = "div", className, children}: {as?: "div" | "ul" | "ol"; className?: string; children: ReactNode}) {
  return <Tag className={cn("fge-rows flex flex-col", className)}>{children}</Tag>;
}

/**
 * At the largest text size a row of a leading picture, words and a trailing control can't share one
 * line without breaking words a letter at a time. Put `stackRow` on the row and `stackWords` on the
 * words: the picture and the control stay on the first line, at either end, and the words take the
 * whole width under them.
 */
export const stackRow = "max-[299px]:flex-wrap max-[299px]:justify-between max-[299px]:gap-y-1.5";
export const stackWords = "max-[299px]:order-last max-[299px]:basis-full";

/**
 * A row in a grouped card: a fixed 48px leading slot, a title and a line under it, and a trailing slot.
 * Pass `as="li"` inside a list. At the largest text size the words take the row's whole width under the
 * leading and trailing slots, rather than squeezing between them a letter at a time.
 */
export function ListRow({lead, title, sub, trail, as: Tag = "div", className}: {
  lead?: ReactNode; title: ReactNode; sub?: ReactNode; trail?: ReactNode;
  /** "li" inside a list; "span" inside a button or link. */
  as?: "div" | "li" | "span"; className?: string;
}) {
  return (
    <Tag className={cn("flex min-h-16 items-center gap-3.5 py-2 max-[299px]:py-3", stackRow, className)}>
      {lead && <span className="flex w-12 shrink-0 justify-center">{lead}</span>}
      <span className={cn("flex min-w-0 flex-1 flex-col", stackWords)}>
        <span className="text-row-title">{title}</span>
        {sub && <span className="text-body text-[var(--fg-muted)]">{sub}</span>}
      </span>
      {trail && <span className="flex shrink-0 items-center">{trail}</span>}
    </Tag>
  );
}

/** The chevron at the end of a row that opens something. */
export function Chevron() {
  return <Icon name="chevron" size={22} className="text-[var(--fg-muted)]" />;
}

const DISC_TONE = {ink: "material-ink", pine: "material-pine", danger: "bg-danger shadow-[var(--shadow-ink)]"} as const;

/** A 48px disc with an icon, leading a row: lit ink; pine for what is yours; danger for what cannot be undone. */
export function IconDisc({icon, tone = "ink", size = 48, iconSize = 22, className}: {
  icon: Parameters<typeof Icon>[0]["name"]; tone?: keyof typeof DISC_TONE; size?: number; iconSize?: number; className?: string;
}) {
  return (
    <span aria-hidden="true" className={cn("flex shrink-0 items-center justify-center rounded-full text-snow-white", DISC_TONE[tone], className)}
      style={{width: size, height: size}}>
      <Icon name={icon} size={iconSize} strokeWidth={2.3} />
    </span>
  );
}

/** "Only you can see this", with the lock. */
export function OnlyYou({children, className}: {children: ReactNode; className?: string}) {
  return (
    <p className={cn("flex items-center gap-2 text-body font-semibold", className)}>
      <Icon name="lock" size={20} strokeWidth={2.3} />
      <span>{children}</span>
    </p>
  );
}

/** A line with a leading icon in a card: facts like sizes and likes. */
export function Fact({icon, children}: {icon: Parameters<typeof Icon>[0]["name"]; children: ReactNode}) {
  return (
    <p className="flex items-center gap-2.5 text-body font-semibold">
      <Icon name={icon} size={22} strokeWidth={2.3} className="text-pine" />
      <span>{children}</span>
    </p>
  );
}
