"use client";

import {useTranslations} from "next-intl";
import {useActionState, useEffect, type ReactNode} from "react";
import {ErrorBlock} from "@/components/ui/blocks";
import {Button} from "@/components/ui/button";
import {haptic} from "@/components/ui/motion/haptic";
import {Screen} from "@/components/ui/screen";
import {manage, type FormState} from "./actions";

/**
 * Setup step 4. Before the draw, the check and the one "Draw names" button; once the names are drawn,
 * straight to the sealed screen. The organizer never sees who has whom, not even as an animation.
 */
export function DrawStep({exchangeId, version, drawn, canDraw, check, sealed}: {
  exchangeId: string; version: number; drawn: boolean; canDraw: boolean; check: ReactNode; sealed: ReactNode;
}) {
  const t = useTranslations("draw");
  const [state, submit, pending] = useActionState(
    (previous: FormState, data: FormData) => manage(exchangeId, {kind: "draw", expectedVersion: version}, previous, data), {});
  useEffect(() => {
    if (state.feedback) haptic("success");
    else if (state.error) haptic("error");
  }, [state]);

  if (drawn || state.feedback) return sealed;
  return (
    <Screen back={`/family`} actions={<>
      {state.error && <ErrorBlock title={state.error} />}
      <form action={submit} className="flex flex-col">
        <Button type="submit" icon={canDraw ? "shuffle" : undefined} disabled={!canDraw || pending}
          onClick={() => haptic("firm")}>{t("drawNames")}</Button>
      </form>
      {canDraw && <p className="text-center text-body">{t("setup.drawNote")}</p>}
    </>}>
      {check}
    </Screen>
  );
}
