"use client";

import {useEffect, useState} from "react";
import {useLocale, useTranslations} from "next-intl";
import {Button, IconButton, TextButton} from "@/components/ui/button";
import {Card, stackRow, stackWords} from "@/components/ui/card";
import {cn} from "@/components/ui/cn";
import {Icon} from "@/components/ui/icon";
import {useReducedMotion} from "@/components/ui/motion/reduced-motion";
import {toast} from "@/components/ui/toast";
import {demoScenes, HomeScreenDemo} from "./home-screen-demo";
import {useBrowser, type Phone} from "./install-state";

/** The phone the guide shows: the one in hand, until "I have an Android phone" (or an iPhone) picks the other. */
export function useGuidePhone(): [Phone, (phone: Phone) => void] {
  const {phone: detected} = useBrowser();
  const [picked, setPicked] = useState<Phone | null>(null);
  return [picked ?? detected, setPicked];
}

/**
 * The scene the drawing is on. It plays through the steps and starts over, so a glance at any moment shows
 * where the finger goes; Pause holds it. With reduced motion the scenes still change, more slowly, as fades.
 */
function useScenes(phone: Phone, active: boolean) {
  const scenes = demoScenes(phone);
  const [state, setState] = useState({phone, scene: 0});
  const [playing, setPlaying] = useState(true);
  const reduced = useReducedMotion();
  const scene = state.phone === phone ? state.scene : 0;
  useEffect(() => {
    if (!playing || !active) return;
    const hold = scenes[scene].hold * (reduced ? 1.5 : 1);
    const timer = window.setTimeout(() => setState({phone, scene: (scene + 1) % scenes.length}), hold);
    return () => window.clearTimeout(timer);
  }, [phone, scene, scenes, playing, active, reduced]);
  /** Shows a step's first scene; the drawing plays on from there unless it is paused. */
  function show(step: number) {
    setState({phone, scene: Math.max(0, scenes.findIndex((each) => each.step === step))});
  }
  return {scene, step: scenes[scene].step, playing, setPlaying, show};
}

/**
 * Apps like WhatsApp open links in their own browser, which cannot add to the home screen, and does not share
 * this sign-in with Safari or Chrome. Copy a sign-in link for the family, open it there, and sign in with the PIN.
 */
function OtherBrowser({phone, familyId}: {phone: Phone; familyId?: string}) {
  const t = useTranslations("homeScreenGuide");
  const locale = useLocale();
  const iphone = phone === "iphone";
  async function copy() {
    const url = `${window.location.origin}/${locale}/sign-in${familyId ? `?family=${familyId}` : ""}`;
    try {
      await navigator.clipboard.writeText(url);
      toast({message: t(iphone ? "copiedSafari" : "copiedChrome"), icon: "copy"});
    } catch {
      toast({message: t("copyFailed", {address: url}), icon: "alert"});
    }
  }
  return (
    <Card tone="next" className="gap-2.5" data-install-in-app="">
      <div className={cn("flex items-start gap-3", stackRow)}>
        <Icon name="alert" size={24} strokeWidth={2.4} className="mt-0.5" />
        <div className={cn("flex min-w-0 flex-1 flex-col gap-1", stackWords)}>
          <h3 className="text-card-title">{t(iphone ? "inAppTitleSafari" : "inAppTitleChrome")}</h3>
          <p className="text-body text-gold-ink">{t(iphone ? "inAppLeadSafari" : "inAppLeadChrome")}</p>
        </div>
      </div>
      <Button variant="card" icon="copy" onClick={copy}>{t("copy")}</Button>
    </Card>
  );
}

/**
 * Putting the app on the home screen, shown and told: the drawn phone plays the taps for the phone in hand
 * (Safari on iOS 26, or Chrome on Android) while the step it is drawing is said under it; the discs show any step.
 * Used by onboarding's last step and by every "Show me how" (Home's card, You, and Notices).
 * `ground` sets it on the red ground, with the steps on a yarn-white card; in a sheet they sit on the sheet.
 */
export function HomeScreenGuide({phone, onPhone, ground = false, familyId, active = true}: {
  phone: Phone; onPhone: (phone: Phone) => void; ground?: boolean; familyId?: string;
  /** False while hidden (a closed sheet): the drawing rests. */
  active?: boolean;
}) {
  const t = useTranslations("homeScreenGuide");
  const {inApp} = useBrowser();
  const [otherBrowser, setOtherBrowser] = useState(false);
  const {scene, step, playing, setPlaying, show} = useScenes(phone, active);
  const iphone = phone === "iphone";
  const steps = iphone ? ["iphoneStep1", "iphoneStep2", "iphoneStep3"] as const : ["androidStep1", "androidStep2", "androidStep3"] as const;
  const labels = {
    share: t("draw.share"), bookmark: t("draw.bookmark"), find: t("draw.find"), copy: t("draw.copy"), addHome: t("draw.addHome"),
    webApp: t("draw.webApp"), add: t("draw.add"), cancel: t("draw.cancel"), newTab: t("draw.newTab"), bookmarks: t("draw.bookmarks"),
    addHomeAndroid: t("draw.addHomeAndroid"), install: t("draw.install"), installTitle: t("draw.installTitle"), appName: t("draw.appName"),
  };

  // The steps follow the drawing: the words of the step being drawn, right under it, then three numbered discs
  // (tap one to see it drawn) and the pause on one row. A screen reader gets the whole list, in order.
  const card = (
    // on the ground a yarn-white card; in a sheet the same card is the sheet's own colour, so only its content shows
    <Card flush={!ground} className="gap-3 text-ink">
      <ol aria-label={t("steps")} className="min-h-[75px]" aria-live="off">
        {steps.map((key, index) => {
          const now = index + 1 === step;
          return (
            <li key={key} aria-current={now ? "step" : undefined} data-step-now={now || undefined}
              className={cn("text-body font-semibold", stackWords, !now && "sr-only")}>
              {t(key)}
            </li>
          );
        })}
      </ol>
      {/* at the largest text size the pause wraps under the discs */}
      <div className="flex flex-wrap items-center gap-2">
        {steps.map((key, index) => {
          const now = index + 1 === step;
          return (
            <button key={key} type="button" aria-label={t("showStep", {step: index + 1})} aria-pressed={now}
              onClick={() => show(index + 1)}
              className={cn("fge-press inline-flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-full text-body-strong transition-colors duration-200",
                now ? "bg-ink text-snow-white" : "bg-[var(--track,var(--color-card-track))] text-ink")}>
              {index + 1}
            </button>
          );
        })}
        <IconButton icon={playing ? "pause" : "play"} label={t(playing ? "pause" : "play")} className="ml-auto"
          onClick={() => setPlaying(!playing)} />
      </div>
    </Card>
  );

  return (
    <div className="flex flex-col gap-3" data-home-screen-guide={phone}>
      {(inApp || otherBrowser) && <OtherBrowser phone={phone} familyId={familyId} />}
      <div className="mx-auto w-full max-w-[250px]">
        <HomeScreenDemo phone={phone} scene={scene} labels={labels} label={t(iphone ? "demoIphone" : "demoAndroid")} />
      </div>
      {card}
      <div className={cn("flex flex-wrap justify-center gap-x-2", ground ? "text-snow-white" : "text-ink")}>
        <TextButton className="text-current" onClick={() => onPhone(iphone ? "android" : "iphone")}>
          {t(iphone ? "haveAndroid" : "haveIphone")}
        </TextButton>
        {!inApp && !otherBrowser && (
          <TextButton className="text-current" onClick={() => setOtherBrowser(true)}>{t(iphone ? "notSafari" : "notChrome")}</TextButton>
        )}
      </div>
    </div>
  );
}
