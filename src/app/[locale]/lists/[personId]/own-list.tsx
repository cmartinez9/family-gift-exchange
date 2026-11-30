"use client";

import {useState, useTransition, type ChangeEvent} from "react";
import {useFormatter, useLocale, useTranslations} from "next-intl";
import {ButtonLink, TextButton, TextLink} from "@/components/ui/button";
import {Card, Chevron, IconDisc, ListRow} from "@/components/ui/card";
import {EmptyBlock, LoadingBlock} from "@/components/ui/blocks";
import {ItemCard, LoadingPicture, NoPicture} from "@/components/ui/item-card";
import {cn} from "@/components/ui/cn";
import {KnitIn} from "@/components/ui/motion/knit-in";
import {haptic} from "@/components/ui/motion/haptic";
import {AppLink} from "@/components/ui/navigation";
import {Link, useRouter} from "@/i18n/navigation";
import {Sheet} from "@/components/ui/sheet";
import {toast} from "@/components/ui/toast";
import type {ItemKind} from "@/server/lists/validation";
import {itemCommand, saveItem} from "../actions";
import {ItemForm, preparePhoto} from "../item-form";
import {runListAction} from "../client-action";
import {ItemThumb, missesPicture, type ListItemView} from "../item-view";
import {PictureWatch} from "../picture-watch";
import {commitPendingRemovals, removeWithUndo, usePendingRemovals} from "../pending-removals";

export function OwnList({ownerId, items, sizes, closeLabel}: {
  ownerId: string;
  items: readonly ListItemView[];
  /** The "My sizes" row's line, or null when there are none yet. */
  sizes: string | null;
  closeLabel: string;
}) {
  const t = useTranslations("lists");
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const hidden = usePendingRemovals(ownerId, items);
  const [, startTransition] = useTransition();

  const shown = items.filter((item) => !hidden.has(item.id));
  const editingItem = items.find((item) => item.id === editing);
  const editHref = (itemId: string) => `/lists/${ownerId}/items/${itemId}/edit`;
  const open = (itemId: string) => {
    setRound((count) => count + 1);
    setEditing(itemId);
  };

  const takeOff = (item: ListItemView) => {
    setEditing(null);
    haptic("soft");
    removeWithUndo(locale, ownerId, item.id, t("tookOff", {title: item.title}), (error) => t(`feedback.${error}`), router.refresh);
  };

  const command = (item: ListItemView, name: "up" | "down" | "refresh") => {
    setEditing(null);
    startTransition(async () => {
      if ((name === "up" || name === "down") && !await commitPendingRemovals(ownerId)) return;
      const result = await runListAction(() => itemCommand(ownerId, item.id, name));
      if (result?.error) toast({message: t(`feedback.${result.error}`), icon: "alert"});
    });
  };

  const linkHref = `/lists/${ownerId}/items/new?kind=link`;
  const ownHref = `/lists/${ownerId}/items/new?kind=note`;

  return (
    <>
      <div className="flex flex-col gap-card-gap px-edge pt-5 pb-6">
        {shown.length > 0 && (
          <ButtonLink icon="plus" href={linkHref} transition="push" onClick={() => haptic("soft")}>{t("addSomething")}</ButtonLink>
        )}
        {shown.length === 0 && (
          <div className="pt-3">
            <EmptyBlock title={t("emptyTitle")} actions={<>
              <ButtonLink variant="card" transition="push" href={linkHref} icon="link">{t("newLink")}</ButtonLink>
              <TextLink transition="push" href={ownHref} className="self-center text-center">{t("enterYourself")}</TextLink>
            </>}>
              {t("emptyLead")}
            </EmptyBlock>
          </div>
        )}
        {/* sizes are part of a ready list, so the row shows even before the first thing is added */}
        <Card flush className="px-[18px] py-1">
          <AppLink href={`/lists/${ownerId}/profile`} transition="push" className="fge-press block rounded-[24px]">
            <ListRow as="span" lead={<IconDisc icon="shirt" />} title={t("mySizes")} sub={sizes ?? t("sizesEmpty")} trail={<Chevron />} />
          </AppLink>
        </Card>
        <KnitIn as="ul" className="flex flex-col gap-card-gap">
          {shown.map((item) => {
            if (item.pictureComing) {
              // Saved at once; the store's page is still loading (4.4). It turns into the item when it lands.
              return (
                <li key={item.id} data-picture-coming="">
                  <LoadingBlock title={t("pictureComing", {store: item.store ?? ""})}>{t("pictureComingSub")}</LoadingBlock>
                </li>
              );
            }
            // A link the store told us little about is an ordinary card: its tile adds a photo, the card the rest.
            const detailsHint = item.unnamed
              ? <p className="text-body text-[var(--fg-muted)]">{item.price !== null ? t("addName") : t("addDetails")}</p>
              : undefined;
            return (
              <li key={item.id}>
                <article aria-label={item.title}>
                <ItemCard titleAs="h2"
                  picture={missesPicture(item)
                    ? <PhotoTile ownerId={ownerId} item={item} />
                    : <ItemThumb item={item} />}
                  title={(
                    <Link href={editHref(item.id)} aria-label={t("editNamedItem", {title: item.title})}
                      className="break-words after:absolute after:inset-0 after:rounded-item after:content-['']"
                      onClick={(event) => {
                        event.preventDefault();
                        haptic("soft");
                        open(item.id);
                      }}>
                      {/* titles wrap between whole words and never hyphenate; only a word too long for the card breaks */}
                      <span aria-hidden="true" className="hyphens-none">{item.title}</span>
                    </Link>
                  )}
                  store={item.unnamed ? undefined : item.store ?? undefined}
                  price={item.price !== null ? format.number(Number(item.price), {style: "currency", currency: "USD"}) : undefined}
                  details={detailsHint}
                  note={item.note ? <span className="whitespace-pre-wrap break-words">{item.note}</span> : undefined}
                  className="[&_h2]:break-words" />
                </article>
              </li>
            );
          })}
        </KnitIn>
        <PictureWatch waiting={shown.some((item) => item.pictureComing)} />
      </div>

      <Sheet open={Boolean(editingItem)} onClose={() => setEditing(null)} title={t("editItem")} closeLabel={closeLabel}>
        {editingItem && (
          <ItemForm key={`${editingItem.id}-${round}`} ownerId={ownerId} kind={editingItem.kind as ItemKind} mode="sheet"
            initial={editingItem}
            onSaved={() => {
              setEditing(null);
              toast(t("saved"));
            }}
            onRemove={() => takeOff(editingItem)}
            footer={<ItemOrder item={editingItem} items={shown} onCommand={command} />} />
        )}
      </Sheet>
    </>
  );
}

/** Moving a thing up or down the list, and fetching a link's picture again: quiet text buttons. */
function ItemOrder({item, items, onCommand}: {
  item: ListItemView; items: readonly ListItemView[]; onCommand: (item: ListItemView, name: "up" | "down" | "refresh") => void;
}) {
  const t = useTranslations("lists");
  const index = items.findIndex(({id}) => id === item.id);
  const first = index <= 0, last = index === items.length - 1;
  if (first && last && !item.url) return null;
  return (
    <div className="flex flex-wrap justify-center gap-x-2">
      {!first && <TextButton onClick={() => onCommand(item, "up")}>{t("moveUp")}</TextButton>}
      {!last && <TextButton onClick={() => onCommand(item, "down")}>{t("moveDown")}</TextButton>}
      {item.url && <TextButton onClick={() => onCommand(item, "refresh")}>{t("refresh")}</TextButton>}
    </div>
  );
}

/**
 * The missing picture's knit tile, as the one-tap way to add a photo: it opens the phone's photo picker and
 * saves the photo straight onto the item. The rest of the card still opens the edit sheet.
 */
function PhotoTile({ownerId, item}: {ownerId: string; item: ListItemView}) {
  const t = useTranslations("lists");
  const [saving, setSaving] = useState(false);

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    setSaving(true);
    try {
      const form = new FormData();
      form.set("photo", await preparePhoto(file));
      const result = await runListAction(() => saveItem(ownerId, item.id, item.kind as ItemKind, true, {}, form));
      if (result.error) {
        toast({message: t(`feedback.${result.error}`), icon: "alert"});
        return;
      }
      haptic("success");
      toast(t("photoAdded"));
    } catch {
      toast({message: t("feedback.invalid-photo"), icon: "alert"});
    } finally {
      setSaving(false);
    }
  }

  if (saving) {
    return (
      <span className="relative z-[1] block shrink-0">
        <LoadingPicture size={72} />
        <span role="status" className="sr-only">{t("addingPhoto")}</span>
      </span>
    );
  }
  return (
    // Above the title's whole-card link, so a tap on the tile picks a photo rather than opening the sheet.
    <label className={cn("fge-press relative z-[1] block shrink-0 cursor-pointer rounded-picture",
      "has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-3 has-[:focus-visible]:outline-[var(--focus,var(--color-ink))]")}>
      <NoPicture />
      <input type="file" accept="image/*" className="absolute inset-0 size-full cursor-pointer opacity-0"
        aria-label={t("addPhotoOf", {title: item.title})} onChange={(event) => void choose(event)} />
    </label>
  );
}
