import type {ReactNode} from "react";
import {cn} from "../cn";

/**
 * Knit-in: staggered card entrances; `variant="home"` uses Home's slower rhythm.
 * Wrap a list to animate its children; `one` animates a single newly inserted item.
 * See design/DESIGN.md#motion for timing, reduced motion and screen-arrival suppression.
 */
export function KnitIn({as: Tag = "div", variant = "list", one = false, className, children}: {
  as?: "div" | "ul" | "ol" | "section"; variant?: "list" | "home"; one?: boolean; className?: string; children: ReactNode;
}) {
  return (
    <Tag className={cn(one ? "fge-arrive-one" : "fge-arrive", className)} data-variant={variant}>
      {children}
    </Tag>
  );
}
