"use client";

import {useEffect} from "react";
import {useTranslations} from "next-intl";
import {useRouter} from "@/i18n/navigation";
import {rememberAdded} from "@/components/home-screen/actions";
import {HomeScreenGuide, useGuidePhone} from "@/components/home-screen/home-screen-guide";
import {useStandalone} from "@/components/home-screen/install-state";
import {ButtonLink, TextLink} from "@/components/ui/button";
import {PageTitle} from "@/components/ui/page-header";
import {Screen} from "@/components/ui/screen";
import {WelcomeSteps} from "../../sign-in/get-in";

const ADDED = "/welcome/done?home=added";
const LATER = "/welcome/done?home=later";

/**
 * Put it on your home screen (step 5): the animated guide for the phone in hand, then "I added it" (remembered, as
 * in the guide sheet), or skip, which leaves Home's "Finish setting up" card to ask again.
 * Opened from the home-screen icon already, the step has nothing to ask, so it goes straight on to All set.
 */
export function HomeScreenStep({familyId}: {familyId: string}) {
  const t = useTranslations("getIn.homeStep");
  const sizes = useTranslations("getIn.sizes");
  const router = useRouter();
  const standalone = useStandalone(false);
  const [phone, setPhone] = useGuidePhone();
  useEffect(() => {
    if (standalone) router.replace(ADDED);
  }, [standalone, router]);

  return (
    <Screen back="/welcome/list" actions={<>
      <ButtonLink href={ADDED} icon="check" onClick={() => void rememberAdded().catch(() => {})}>{t("added")}</ButtonLink>
      <TextLink href={LATER} className="self-center">{sizes("skip")}</TextLink>
    </>}>
      <WelcomeSteps step={5} back={{href: "/welcome/list", step: "list"}} />
      <PageTitle title={t("title")} lead={t("lead")} />
      <div className="px-edge pt-5 pb-4" data-home-screen-step="">
        <HomeScreenGuide phone={phone} onPhone={setPhone} ground familyId={familyId} active={!standalone} />
      </div>
    </Screen>
  );
}
