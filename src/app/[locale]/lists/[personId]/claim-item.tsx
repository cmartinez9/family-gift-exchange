"use client";

import {useState, useTransition, type ReactNode} from "react";
import {useFormatter, useTranslations} from "next-intl";
import {Button, TextButton, TextLink} from "@/components/ui/button";
import {Track} from "@/components/ui/card";
import {Icon} from "@/components/ui/icon";
import {AppLink} from "@/components/ui/navigation";
import {BudgetMeasure, ItemCard, MineLine, StatusLine} from "@/components/ui/item-card";
import {ClaimCard} from "@/components/ui/motion/claim";
import {toast} from "@/components/ui/toast";
import {claimCommand} from "../actions";
import {runListAction} from "../client-action";
import {ItemThumb, type ListItemView} from "../item-view";

/** Whose list "Add to my list too" adds to: yours, or (while helping) the helped person's, by name. */
export type AddsTo = {id: string; name: string | null};

/**
 * "Add to my list too", 12px under the thing's other action, on every card: it opens the thing in a form
 * on its own page to check before it lands. Once the list you act for has it (a copy, or the same store
 * link), the card says so instead, with the way to it.
 */
function CopyLine({ownerId, item, addsTo}: {ownerId: string; item: ListItemView; addsTo: AddsTo}) {
  const t = useTranslations("lists");
  const name = addsTo.name;
  if (item.onMyList) {
    return (
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3" data-copy="on-list">
        <p className="flex min-h-12 items-center gap-2 text-body font-semibold text-[var(--fg-muted)]">
          <Icon name="check" size={20} strokeWidth={2.6} className="shrink-0" />
          <span>{name ? t("copy.onListFor", {name}) : t("copy.onList")}</span>
        </p>
        <TextLink href={`/lists/${addsTo.id}`} transition="tab" className="-mr-3 text-[var(--fg)]">{t("copy.seeIt")}</TextLink>
      </div>
    );
  }
  return (
    <AppLink href={`/lists/${ownerId}/items/${item.id}/copy`} transition="push" data-copy="add"
      className="mt-3 -ml-3 inline-flex min-h-12 cursor-pointer items-center gap-2.5 self-start px-3 text-left text-body font-semibold text-[var(--fg)]">
      <Icon name="plus" size={22} strokeWidth={2.4} className="shrink-0" />
      <span className="underline underline-offset-4">{name ? t("copy.addFor", {name}) : t("copy.add")}</span>
    </AppLink>
  );
}

/**
 * One gift on someone else's list. Rose when someone else is getting it, with no name. "I'm getting this"
 * dyes the card pine from your thumb and hangs a knitted tag on it; Undo lifts the tag. If someone else
 * got there a second first, the card turns rose and says so in words. Every card can also be added to the
 * list you act for (CopyLine).
 */
export function ClaimItem({actingAs, ownerId, item, budget, canClaim, addsTo}: {
  actingAs: string;
  /** Whose list this is. */
  ownerId: string;
  item: ListItemView;
  canClaim: boolean;
  addsTo: AddsTo;
  /** Your person's budget, for the measure under each price. */
  budget?: string | null;
}) {
  const t = useTranslations("lists");
  const format = useFormatter();
  const [state, setState] = useState({item, claimed: item.claim === "mine", late: false});
  const {claimed, late} = state;
  if (state.item !== item) setState({item, claimed: item.claim === "mine", late: false});
  const [pending, startTransition] = useTransition();
  const money = (amount: string | number) => format.number(Number(amount), {style: "currency", currency: "USD"});

  const run = (command: "claim" | "undo") => {
    const previous = claimed;
    const next = command === "claim";
    setState((current) => ({...current, claimed: next}));
    startTransition(async () => {
      const {error} = await runListAction(() => claimCommand(actingAs, item.id, command, next));
      if (!error) return;
      setState((current) => current.item === item ? {...current, claimed: previous, late: error === "already-claimed"} : current);
      if (error !== "already-claimed") toast({message: t(`feedback.${error}`), icon: "alert"});
    });
  };

  // A thing named only by its store ("Amazon") says where to see it rather than repeating the store's name.
  const store = item.store && (item.url
    ? (
      <a href={item.url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
        {item.unnamed ? t("openStore", {store: item.store}) : (
          <>
            <span className="sr-only">{t("openStore", {store: item.store})}</span>
            <span aria-hidden="true">{item.store}</span>
          </>
        )}
      </a>
    )
    : !item.unnamed && item.store);
  const common = {
    titleAs: "h2" as const,
    picture: <ItemThumb item={item} />,
    // titles wrap between whole words and never hyphenate; only a word too long for the card breaks
    title: <span className="break-words hyphens-none">{item.title}</span>,
    store: store || undefined,
    price: item.price !== null ? money(item.price) : undefined,
    note: item.note ? <span className="whitespace-pre-wrap break-words">{item.note}</span> : undefined,
  };
  const measure = budget && item.price !== null
    ? <BudgetMeasure price={Number(item.price)} budget={Number(budget)}
      underLabel={t("budgetOf", {amount: money(budget)})} overLabel={t("budgetOver", {amount: money(budget)})} />
    : null;

  const copy = <CopyLine ownerId={ownerId} item={item} addsTo={addsTo} />;
  let card: ReactNode;
  if (!canClaim) {
    card = <ItemCard {...common} details={copy} />;
  } else if (late || item.claim === "someone") {
    card = (
      <ItemCard tone="taken" {...common}
        details={<>{measure}<StatusLine>{late ? t("justGot") : t("someone")}</StatusLine>{copy}</>}
        after={late ? <Track className="mt-3"><p className="text-body" role="status">{t("lateTap")}</p></Track> : undefined} />
    );
  } else {
    card = (
      <ClaimCard claimed={claimed}
        base={(
          <ItemCard tag="space" {...common}
            details={<>
              {measure}
              <Button variant="small" icon="gift" className="mt-2.5" data-claim-origin="" disabled={pending}
                onClick={() => run("claim")}>{t("claim")}</Button>
              {copy}
            </>} />
        )}
        mine={(
          <ItemCard tone="mine" tag="space" {...common}
            details={<>{measure}{copy}</>}
            after={(
              <MineLine action={<TextButton disabled={pending} onClick={() => run("undo")}>{t("undoClaim")}</TextButton>}>
                {t("mine")}
              </MineLine>
            )} />
        )} />
    );
  }
  return (
    <article aria-label={item.title} aria-busy={pending}
      data-claim={late ? "late" : item.claim === "someone" ? "someone" : claimed ? "mine" : "open"}>
      {card}
    </article>
  );
}
