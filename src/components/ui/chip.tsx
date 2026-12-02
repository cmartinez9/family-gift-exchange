"use client";

import {useId, type ButtonHTMLAttributes} from "react";
import {cn} from "./cn";
import {haptic} from "./motion/haptic";

const CHIP = "fge-press inline-flex h-12 min-w-12 items-center justify-center rounded-pill px-3 text-body-strong whitespace-nowrap cursor-pointer";
// Neutral means neutral: a picked chip is lit ink, never pine or gold; an unpicked one is pressed into the felt.
const OFF = "well bg-[var(--track,var(--card-track))] text-ink";
const ON = "material-ink text-snow-white";

/** A 48px toggle chip (a suggestion, a filter). */
export function Chip({pressed = false, onPressedChange, className, children, onClick, ...rest}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> & {
  pressed?: boolean; onPressedChange?: (pressed: boolean) => void;
}) {
  return (
    <button type="button" aria-pressed={pressed} className={cn(CHIP, pressed ? ON : OFF, className)}
      onClick={(event) => {
        onClick?.(event);
        haptic("tick");
        onPressedChange?.(!pressed);
      }} {...rest}>
      {children}
    </button>
  );
}

/**
 * One choice from a row of chips (sizes). Real radio buttons underneath, so arrow keys and forms work.
 * `round` lays short labels out as one row of 48px discs spread across the card (XS to 2XL).
 */
export function ChoiceChips({legend, name, options, value, onChange, className, legendClassName, round = false, disabled = false}: {
  legend: string; name: string; options: ReadonlyArray<{value: string; label: string}>; value?: string | null;
  onChange?: (value: string) => void; className?: string; legendClassName?: string; round?: boolean; disabled?: boolean;
}) {
  const id = useId();
  return (
    <fieldset disabled={disabled} className={cn("flex min-w-0 flex-col gap-2", className)}>
      <legend className={cn("mb-2 text-body font-bold", legendClassName)}>{legend}</legend>
      <div className={cn("flex flex-wrap", round ? "justify-between gap-y-1.5" : "gap-1.5")}>
        {options.map((option) => {
          const checked = value === option.value;
          return (
            <label key={option.value} className={cn(CHIP, round ? "size-12 flex-none px-0" : "flex-auto", "has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-3 has-[:focus-visible]:outline-[var(--focus,var(--color-ink))]", checked ? ON : OFF)}>
              <input type="radio" className="sr-only" name={name} id={`${id}-${option.value}`} value={option.value} checked={checked}
                onChange={() => {
                  haptic("tick");
                  onChange?.(option.value);
                }} />
              {option.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
