"use client";

import {useTranslations} from "next-intl";
import {TextLink} from "@/components/ui/button";
import {Icon} from "@/components/ui/icon";
import {AppLink} from "@/components/ui/navigation";

/** Whose list "Add to my list too" adds to: yours, or (while helping) the helped person's, by name. */
export type AddsTo = {id: string; name: string | null};

/**
 * "Add to my list too", 12px under the thing's other action, on every card: it opens the thing in a form
 * on its own page to check before it lands. Once the list you act for has it (a copy, or the same store
 * link), the card says so instead, with the way to it.
 */
export function CopyLine({ownerId, item, addsTo, exchangeId}: {
  ownerId: string; item: {id: string; onMyList?: boolean}; addsTo: AddsTo; exchangeId?: string;
}) {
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
    <AppLink href={`/lists/${ownerId}/items/${item.id}/copy${exchangeId ? `?exchange=${encodeURIComponent(exchangeId)}` : ""}`} transition="push" data-copy="add"
      className="mt-3 -ml-3 inline-flex min-h-12 cursor-pointer items-center gap-2.5 self-start px-3 text-left text-body font-semibold text-[var(--fg)]">
      <Icon name="plus" size={22} strokeWidth={2.4} className="shrink-0" />
      <span className="underline underline-offset-4">{name ? t("copy.addFor", {name}) : t("copy.add")}</span>
    </AppLink>
  );
}

