"use client";

import {useEffect, useState, useTransition} from "react";
import {unstable_rethrow} from "next/navigation";
import {useTranslations} from "next-intl";
import {useRouter} from "@/i18n/navigation";
import {rememberAdded} from "@/components/home-screen/actions";
import {HomeScreenGuide, useGuidePhone} from "@/components/home-screen/home-screen-guide";
import {useStandalone} from "@/components/home-screen/install-state";
import {Button, TextLink} from "@/components/ui/button";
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
export function HomeScreenStep({familyId, actingAs}: {familyId: string; actingAs: string}) {
  const t = useTranslations("getIn.homeStep");
  const sizes = useTranslations("getIn.sizes");
  const guide = useTranslations("homeScreenGuide");
  const router = useRouter();
  const standalone = useStandalone(false);
  const [phone, setPhone] = useGuidePhone();
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (standalone) router.replace(ADDED);
  }, [standalone, router]);

  return (
    <Screen back="/welcome/list" actions={<>
      {failed && <p role="alert" className="text-center text-body font-semibold">{guide("saveFailed")}</p>}
      <Button icon="check" disabled={pending} aria-busy={pending} onClick={() => {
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
          router.push(ADDED);
        });
      }}>{t("added")}</Button>
      <TextLink href={LATER} className="self-center" aria-disabled={pending} onClick={(event) => {
        if (pending) event.preventDefault();
      }}>{sizes("skip")}</TextLink>
    </>}>
      <WelcomeSteps step={5} back={{href: "/welcome/list", step: "list"}} />
      <PageTitle title={t("title")} lead={t("lead")} />
      <div className="px-edge pt-5 pb-4" data-home-screen-step="">
        <HomeScreenGuide phone={phone} onPhone={setPhone} ground familyId={familyId} active={!standalone} />
      </div>
    </Screen>
  );
}
