"use client";

import {useActionState, useEffect, useOptimistic, useRef, useState, useTransition, type ReactNode} from "react";
import {useTranslations} from "next-intl";
import {Button} from "@/components/ui/button";
import {cn} from "@/components/ui/cn";
import {Icon} from "@/components/ui/icon";
import {haptic} from "@/components/ui/motion/haptic";
import {useFormMove} from "@/components/ui/motion/page-motion";
import {toast} from "@/components/ui/toast";
import type {Feedback, FormState} from "./action-types";
import {undoCopyItem} from "./actions";
import type {AddsTo} from "./copy-line";
import {runListAction} from "./client-action";

/** A problem in words, with the alert icon; or nothing. Saved feedback is a toast. */
export function FormFeedback({error, className}: {error?: Feedback; className?: string}) {
  const t = useTranslations("lists");
  if (!error) return null;
  return (
    <p role="alert" className={cn("flex items-start gap-2.5 text-body font-semibold", className)}>
      <Icon name="alert" size={22} strokeWidth={2.4} className="mt-px" />
      <span>{t(`feedback.${error}`)}</span>
    </p>
  );
}

export function ListForm({
  action, label, variant = "card", className, children, move,
}: {
  action: (state: FormState, form: FormData) => Promise<FormState>;
  label: string;
  variant?: "card" | "outline";
  className?: string;
  children?: ReactNode;
  /** How the screen the form returns to arrives: "back" when it goes back up to the list (page-motion.ts). */
  move?: "back";
}) {
  const [state, dispatch, pending] = useActionState<FormState, FormData>(
    (previous, form) => runListAction(() => action(previous, form)), {},
  );
  const onSubmit = useFormMove(pending);
  const t = useTranslations("lists");
  useEffect(() => {
    if (state.status === "saved") toast(t("saved"));
  }, [state, t]);
  return (
    <form action={dispatch} onSubmit={onSubmit} onReset={(event) => event.preventDefault()} data-move={move} className={cn("flex flex-col gap-3", className)}>
      {children}
      <Button type="submit" variant={variant} disabled={pending}>{pending ? t("saving") : label}</Button>
      <FormFeedback error={state.error} />
    </form>
  );
}

/**
 * Bought and Wrapped: a pill on the card's track with a tick. A real checkbox underneath, so it reads
 * and works as one; the tick saves at once and steps back if the save fails.
 */
export function ChecklistTick({
  label, checked, action, onPine = false,
}: {
  label: string;
  checked: boolean;
  /** On a pine card the tick is a white disc with a pine check. */
  onPine?: boolean;
  action: (checked: boolean, state: FormState) => Promise<FormState>;
}) {
  const [current, setCurrent] = useOptimistic(checked);
  const [state, setState] = useState<FormState>({});
  const [pending, startTransition] = useTransition();
  return (
    // two to a row; one to a row when the text is too large for two
    <div className="flex min-w-0 grow basis-[8.5rem] flex-col gap-1">
      {/* at the largest text size the tick sits over its word, so the word keeps the pill's width */}
      <label className={cn("fge-press relative flex min-h-[52px] cursor-pointer items-center gap-3 rounded-pill bg-[var(--track)] py-2 pr-4 pl-2.5 text-body-strong",
        "max-[299px]:flex-col max-[299px]:items-start max-[299px]:gap-1.5 max-[299px]:rounded-[24px] max-[299px]:py-2.5 max-[299px]:pr-3 max-[299px]:pl-3",
        "has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-3 has-[:focus-visible]:outline-[var(--focus)]")}>
        <input
          type="checkbox" checked={current} disabled={pending} className="absolute inset-0 cursor-pointer rounded-pill opacity-0"
          onChange={(event) => {
            const next = event.currentTarget.checked;
            if (next) haptic("tick");
            startTransition(async () => {
              setCurrent(next);
              const result = await runListAction(() => action(next, {}));
              setState(result);
            });
          }}
        />
        <TickMark done={current} onPine={onPine} />
        <span>{label}</span>
      </label>
      <FormFeedback error={state.error} />
    </div>
  );
}

/** The tick in a pill. Neutral means neutral: ink on a light card, white on a pine one. */
function TickMark({done, onPine}: {done: boolean; onPine: boolean}) {
  return (
    <span aria-hidden="true" className={cn("inline-flex size-[34px] shrink-0 items-center justify-center rounded-full",
      done ? (onPine ? "material-cream text-pine" : "material-ink text-snow-white") : cn("border-[2.5px]", onPine ? "border-white/45" : "border-ink/30"))}>
      {done && <Icon name="check" size={20} strokeWidth={3} />}
    </span>
  );
}

/**
 * A toast the page asks for after a redirect ("Added to your list"), then the address drops the ask so a
 * reload does not repeat it. `undo` takes the thing just added back off its list (Add to my list too).
 */
export function FlashToast({message, undo}: {message: string | null; undo?: {ownerId: string; itemId: string; sourceItemId: string}}) {
  const t = useTranslations("lists");
  const shown = useRef<string | null>(null);
  const ownerId = undo?.ownerId, itemId = undo?.itemId, sourceItemId = undo?.sourceItemId;
  useEffect(() => {
    if (!message) return;
    const ask = `${message}\n${itemId ?? ""}`;
    if (shown.current === ask) return;
    shown.current = ask;
    haptic("success");
    toast(ownerId && itemId && sourceItemId ? {message, undo: () => {
      void runListAction(() => undoCopyItem(ownerId, itemId, sourceItemId)).then((result) => {
        if (result.error) toast({message: t(`feedback.${result.error}`), icon: "alert"});
      });
    }} : message);
    // drop the ask from the address without navigating again
    const url = new URL(window.location.href);
    url.searchParams.delete("done");
    url.searchParams.delete("copy");
    window.history.replaceState(window.history.state, "", url);
  }, [message, ownerId, itemId, sourceItemId, t]);
  return null;
}

export function CopyFlashToast({done, copy, items, addsTo}: {
  done?: string; copy?: string; items: {id: string; myCopyId?: string}[]; addsTo?: AddsTo;
}) {
  const t = useTranslations("lists");
  const source = done === "copied" && copy ? items.find(({myCopyId}) => myCopyId === copy) : undefined;
  if (!source || !addsTo || !copy) return null;
  return <FlashToast message={addsTo.name ? t("copy.addedFor", {name: addsTo.name}) : t("added")}
    undo={{ownerId: addsTo.id, itemId: copy, sourceItemId: source.id}} />;
}
