"use client";

import {useTranslations} from "next-intl";
import {Button} from "@/components/ui/button";
import {Sheet} from "@/components/ui/sheet";
import {HomeScreenGuide, useGuidePhone} from "./home-screen-guide";

/** "Show me how", wherever it is asked: the animated guide in a sheet, for the phone in hand. */
export function HomeScreenSheet({open, onClose, familyId}: {open: boolean; onClose: () => void; familyId?: string}) {
  const t = useTranslations("homeScreenGuide");
  const ui = useTranslations("ui");
  const [phone, setPhone] = useGuidePhone();
  return (
    <Sheet open={open} onClose={onClose} title={t(phone === "iphone" ? "iphoneTitle" : "androidTitle")} closeLabel={ui("close")}>
      {/* the drawing only plays while the sheet is open */}
      <HomeScreenGuide phone={phone} onPhone={setPhone} familyId={familyId} active={open} />
      <Button variant="card" onClick={onClose}>{t("gotIt")}</Button>
    </Sheet>
  );
}
