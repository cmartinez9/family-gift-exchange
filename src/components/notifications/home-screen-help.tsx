"use client";

import {useTranslations} from "next-intl";
import {useState} from "react";
import {HomeScreenSheet} from "@/components/home-screen/home-screen-sheet";
import {useStandalone} from "@/components/home-screen/install-state";
import {TextButton} from "@/components/ui/button";
import {Card} from "@/components/ui/card";
import {cn} from "@/components/ui/cn";

/**
 * "Put this on your home screen? Show me how": the animated guide in a sheet, for the phone in hand.
 * Opened from the home-screen icon there is nothing to show, so the link is not there.
 */
export function HomeScreenHelp({className, familyId, actingAs = null, card = false}: {
  className?: string; familyId?: string; actingAs?: string | null;
  /** On its own yarn-white card, as on You. */
  card?: boolean;
}) {
  const t = useTranslations("notify.install");
  const [open, setOpen] = useState(false);
  const standalone = useStandalone(true);
  if (standalone) return null;
  const prompt = (
    <TextButton className={cn("-ml-3 self-start text-left", className)} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {t("prompt")}
    </TextButton>
  );
  return (
    <>
      {card ? <Card flush className="px-[18px] py-0.5">{prompt}</Card> : prompt}
      <HomeScreenSheet open={open} onClose={() => setOpen(false)} familyId={familyId} actingAs={actingAs} />
    </>
  );
}
