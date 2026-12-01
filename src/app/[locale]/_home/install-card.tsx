"use client";

import {useState, useSyncExternalStore} from "react";
import {useTranslations} from "next-intl";
import {HomeScreenSheet} from "@/components/home-screen/home-screen-sheet";
import {isStandalone} from "@/components/home-screen/install-state";
import {Button, IconButton} from "@/components/ui/button";
import {Card, stackRow, stackWords} from "@/components/ui/card";
import {cn} from "@/components/ui/cn";
import {KnitMotif} from "@/components/ui/knit/knit-motif";
import {haptic} from "@/components/ui/motion/haptic";
import {toast} from "@/components/ui/toast";

const DISMISSED = "fge-install-dismissed";
const listeners = new Set<() => void>();
let dismissedFallback: boolean | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  const media = window.matchMedia("(display-mode: standalone)");
  media.addEventListener("change", listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    media.removeEventListener("change", listener);
    window.removeEventListener("storage", listener);
  };
}

function readDismissed() {
  if (dismissedFallback !== undefined) return dismissedFallback;
  try {
    return window.localStorage.getItem(DISMISSED) === "1";
  } catch {
    return false;
  }
}

function setDismissed(on: boolean) {
  try {
    if (on) window.localStorage.setItem(DISMISSED, "1");
    else window.localStorage.removeItem(DISMISSED);
    dismissedFallback = undefined;
  } catch {
    dismissedFallback = on;
  }
  listeners.forEach((listener) => listener());
}

/** Hidden once the app is on the home screen, or once you said "not now". */
function hidden() {
  return isStandalone() || readDismissed();
}

/**
 * "Put it on your home screen": the gold next step on Home until the app is installed. "Show me how"
 * opens the animated guide for this phone; the cross puts the card away with Undo ("It's in Settings any time").
 */
export function InstallCard({familyId}: {familyId?: string}) {
  const t = useTranslations("homeScreen");
  const isHidden = useSyncExternalStore(subscribe, hidden, () => true);
  const [open, setOpen] = useState(false);
  if (isHidden) return null;

  return (
    <>
      <Card tone="next" data-install="">
        <div className={cn("flex items-start gap-4", stackRow)}>
          <span aria-hidden="true" className="flex size-12 shrink-0 items-center justify-center rounded-app-icon bg-sweater-red">
            <KnitMotif name="flake" cell={3.6} colors={{"#": "var(--color-yarn-white)"}} />
          </span>
          <div className={cn("flex min-w-0 flex-1 flex-col", stackWords)}>
            <h2 className="text-card-title">{t("installTitle")}</h2>
            <p className="pt-0.5 text-body text-gold-ink">{t("installLead")}</p>
          </div>
          <IconButton icon="close" label={t("installDismiss")} tone="track" onClick={() => {
            haptic("soft");
            setDismissed(true);
            toast({message: t("installDismissed"), icon: "undo", undo: () => setDismissed(false)});
          }} />
        </div>
        <Button variant="card" className="mt-3.5" onClick={() => {
          haptic("soft");
          setOpen(true);
        }}>{t("installButton")}</Button>
      </Card>
      <HomeScreenSheet open={open} onClose={() => setOpen(false)} familyId={familyId} />
    </>
  );
}
