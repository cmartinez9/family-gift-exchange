"use client";

import Image from "next/image";
import {unstable_rethrow} from "next/navigation";
import {useState, useTransition} from "react";
import {useTranslations} from "next-intl";
import {Button, TextButton} from "@/components/ui/button";
import {haptic} from "@/components/ui/motion/haptic";
import {Sheet} from "@/components/ui/sheet";
import {rememberAdded} from "./actions";
import {HomeScreenGuide, useGuidePhone} from "./home-screen-guide";

/**
 * "Show me how", wherever it is asked: the animated guide in a sheet, for the phone in hand, ending with
 * **I added it** or **Not now**. "I added it" is remembered (what it counts for is `homeScreenDone` in ./added),
 * then the sheet says to open the gift on the home screen and sign in there once.
 */
export function HomeScreenSheet({open, onClose, familyId, actingAs, onAdded, onAddedClosed}: {
  open: boolean;
  /** Puts the sheet away; also called once it has finished closing, however it was closed. */
  onClose: () => void;
  familyId?: string;
  actingAs: string | null;
  /** Called after "I added it" is saved, before "Now open the gift" shows. */
  onAdded?: () => void;
  /** Called once the sheet has finished closing after "I added it", and the server has remembered it. */
  onAddedClosed?: () => void;
}) {
  const t = useTranslations("homeScreenGuide");
  const ui = useTranslations("ui");
  const [phone, setPhone] = useGuidePhone();
  const [step, setStep] = useState<"guide" | "open">("guide");
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  // each opening starts at the guide
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setStep("guide");
      setFailed(false);
    }
  }
  const opening = step === "open";

  const title = opening ? (
    <span className="flex flex-col items-start gap-5 pt-1">
      {/* the icon to look for: the gift on green */}
      <Image src="/gift-192.png" alt="" width={72} height={72} className="size-[72px] rounded-[16px] shadow-[var(--shadow-picture)]" />
      <span>{t("openTitle")}</span>
    </span>
  ) : t(phone === "iphone" ? "iphoneTitle" : "androidTitle");

  return (
    <Sheet open={open} title={title} closeLabel={ui("close")} onClose={() => {
      if (opening) onAddedClosed?.();
      onClose();
    }}>
      {opening ? (
        <div className="flex flex-col gap-8" data-open-the-gift="">
          <p className="text-body">{t("openLead")}</p>
          <Button variant="card" onClick={onClose}>{t("gotIt")}</Button>
        </div>
      ) : (
        <>
          {/* the drawing only plays while the guide is showing */}
          <HomeScreenGuide phone={phone} onPhone={setPhone} familyId={familyId} active={open} />
          <div className="flex flex-col items-center gap-2 pt-4">
            {failed && <p role="alert" className="text-center text-body font-semibold">{t("saveFailed")}</p>}
            <Button variant="card" icon="check" disabled={pending} aria-busy={pending} onClick={() => {
              setFailed(false);
              start(async () => {
                try {
                  if (!await rememberAdded(actingAs)) {
                    setFailed(true);
                    return;
                  }
                } catch (error) {
                  unstable_rethrow(error);
                  setFailed(true);
                  return;
                }
                haptic("success");
                onAdded?.();
                setStep("open");
              });
            }}>{t("added")}</Button>
            <TextButton disabled={pending} onClick={onClose}>{t("notNow")}</TextButton>
          </div>
        </>
      )}
    </Sheet>
  );
}
