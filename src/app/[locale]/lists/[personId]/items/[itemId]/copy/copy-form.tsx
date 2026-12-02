"use client";

import {useActionState, useEffect, useId, useRef, useState} from "react";
import {useTranslations} from "next-intl";
import {Button, TextButton} from "@/components/ui/button";
import {cn} from "@/components/ui/cn";
import {Icon} from "@/components/ui/icon";
import {TextArea, TextField} from "@/components/ui/inputs";
import {ItemPicture, NoPicture} from "@/components/ui/item-card";
import {haptic} from "@/components/ui/motion/haptic";
import {useFormMove} from "@/components/ui/motion/page-motion";
import {NOTE_LIMIT, TITLE_LIMIT, type ItemKind} from "@/server/lists/validation";
import type {Feedback, FormState} from "../../../../action-types";
import {copyItem} from "../../../../actions";
import {runListAction} from "../../../../client-action";
import {FormFeedback} from "../../../../controls";
import {copiedPicture, preparePhoto} from "../../../../item-form";

type CopySource = {
  kind: ItemKind;
  /** Empty for a link its store gave no name: the field asks for one, and an empty one keeps the store's. */
  title: string;
  note: string | null;
  price: string | null;
  url: string | null;
  store: string | null;
  unnamed?: boolean;
  photo?: string;
};

const limit = (value: string, length: number) => [...value].slice(0, length).join("");

/**
 * Someone else's thing, filled in to check before it lands on the list you act for: its picture (tap it to
 * choose another), the store's link, then Name, Price and their Note, all yours to change. It saves as your
 * own copy and goes back to their list (copyItem).
 */
export function CopyForm({actingAs, itemId, initial, submitLabel, exchangeId}: {
  actingAs: string;
  itemId: string;
  initial: CopySource;
  exchangeId?: string;
  /** "Add to my list", or "Add to Tito’s list" while helping. */
  submitLabel: string;
}) {
  const t = useTranslations("lists");
  const [state, dispatch, pending] = useActionState<FormState, FormData>(
    (previous, form) => runListAction(() => copyItem(actingAs, itemId, previous, form)), {},
  );
  const onSubmit = useFormMove(pending);
  const [title, setTitle] = useState(initial.title);
  const [price, setPrice] = useState(initial.price ?? "");
  const [note, setNote] = useState(initial.note ?? "");
  const [upload, setUpload] = useState<{file: File; url: string} | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [photoError, setPhotoError] = useState<Feedback>();
  const photoRequestId = useRef(0);
  const photoInput = useRef<HTMLInputElement>(null);
  const ids = useId();

  useEffect(() => () => {
    if (upload) URL.revokeObjectURL(upload.url);
  }, [upload]);

  /** A chosen or pasted photo goes through the same preparation, limits and upload as adding one. */
  async function takePhoto(source: File | null | undefined | "clipboard") {
    const id = ++photoRequestId.current;
    setPhotoError(undefined);
    setPreparing(true);
    try {
      const file = source === "clipboard" ? await copiedPicture() : source;
      if (id !== photoRequestId.current) return;
      if (source === "clipboard") {
        if (!file) {
          setPhotoError("no-pasted-photo");
          return;
        }
        if (photoInput.current) photoInput.current.value = "";
      }
      if (!file) return;
      const prepared = await preparePhoto(file);
      if (id !== photoRequestId.current) return;
      setUpload({file: prepared, url: URL.createObjectURL(prepared)});
      haptic("light");
    } catch {
      if (id !== photoRequestId.current) return;
      setPhotoError("invalid-photo");
      if (photoInput.current) photoInput.current.value = "";
    } finally {
      if (id === photoRequestId.current) setPreparing(false);
    }
  }

  function submit(form: FormData) {
    if (upload) form.set("photo", upload.file);
    else form.delete("photo");
    dispatch(form);
  }

  const picture = upload?.url ?? initial.photo;
  const unnamed = Boolean(initial.unnamed);
  return (
    <form action={submit} onSubmit={onSubmit} onReset={(event) => event.preventDefault()} className="flex flex-col gap-4"
      data-item-form="copy" data-move="back">
      {exchangeId && <input type="hidden" name="exchangeId" value={exchangeId} />}
      <div className="flex flex-col gap-2">
        {/* at the largest text size the link and photo actions drop under the picture */}
        <div className="flex items-start gap-4 max-[299px]:flex-col max-[299px]:gap-3">
          <label className={cn("fge-press relative block shrink-0 cursor-pointer rounded-picture",
            "has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-3 has-[:focus-visible]:outline-[var(--focus,var(--color-ink))]",
            preparing && "opacity-60")}>
            {picture ? <ItemPicture src={picture} /> : <NoPicture />}
            <input type="file" accept="image/*" name="photo" ref={photoInput} disabled={preparing}
              aria-label={picture ? t("replacePhoto") : t("photo")}
              className="absolute inset-0 size-full cursor-pointer rounded-picture opacity-0"
              onChange={(event) => void takePhoto(event.currentTarget.files?.[0])} />
          </label>
          <div className="flex min-w-0 flex-1 flex-col items-start">
            {initial.url && initial.store && (
              <a href={initial.url} target="_blank" rel="noreferrer"
                className="inline-flex min-h-12 items-center gap-2.5 text-body font-semibold">
                <Icon name="link" size={22} strokeWidth={2.3} className="shrink-0" />
                <span className="break-words underline underline-offset-4">{t("openStore", {store: initial.store})}</span>
              </a>
            )}
            <div className="-ml-3 flex flex-wrap">
              {picture && (
                <TextButton disabled={preparing} onClick={() => photoInput.current?.click()}>{t("replacePhoto")}</TextButton>
              )}
              <TextButton disabled={preparing} onClick={() => void takePhoto("clipboard")}>{t("pastePhoto")}</TextButton>
            </div>
          </div>
        </div>
        {preparing && <p role="status" className="text-body text-[var(--fg-muted)]">{t("preparingPhoto")}</p>}
        <FormFeedback error={photoError} />
      </div>
      <TextField id={`${ids}-title`} label={t("title")} name="title" value={title} required={!unnamed}
        hint={unnamed && initial.store ? t("nameHint", {store: initial.store}) : undefined}
        maxLength={TITLE_LIMIT * 2} autoComplete="off"
        onChange={(event) => setTitle(limit(event.currentTarget.value, TITLE_LIMIT))} />
      <TextField id={`${ids}-price`} label={t("price")} name="price" inputMode="decimal" value={price} maxLength={11}
        placeholder="$" onChange={(event) => setPrice(event.currentTarget.value)} />
      <TextArea id={`${ids}-note`} label={t("note")} name="note" value={note} maxLength={NOTE_LIMIT * 2} rows={2}
        onChange={(event) => setNote(limit(event.currentTarget.value, NOTE_LIMIT))} />
      <Button type="submit" variant="card" icon="plus" disabled={preparing || pending}>
        {pending ? t("saving") : submitLabel}
      </Button>
      <FormFeedback error={state.error} />
    </form>
  );
}
