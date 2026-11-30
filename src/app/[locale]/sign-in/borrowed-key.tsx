"use client";

import {useState} from "react";
import {NextIntlClientProvider, useTimeZone, type AbstractIntlMessages} from "next-intl";
import {useRouter} from "@/i18n/navigation";
import {moveView} from "@/components/ui/navigation";
import {beginMove} from "@/components/ui/motion/page-motion";
import {Screen} from "@/components/ui/screen";
import {lendKey} from "./actions";
import {AskForHelp} from "./ask-for-help";
import {WelcomeSteps} from "./get-in";
import {HelpingKey} from "./helping";
import {MakePin, pinForm} from "./pin-screens";

/**
 * A relative's first key opened on a phone signed in as someone else in the family (9.1, 9.2). The phone's
 * owner chooses how to help; handed the phone, the relative makes their own PIN and signs in beside the
 * owner, who stays signed in. Back leaves the key alone and returns to the owner's Home.
 */
export function KeyOnBorrowedPhone({familyId, value, personId, name, organizer, owner}: {
  familyId: string; value: string; personId: string; name: string; organizer: string;
  /** The owner's own language, when the key opened in another: the helping choices are theirs to read. */
  owner?: {locale: "en" | "es"; messages: AbstractIntlMessages};
}) {
  const router = useRouter();
  const timeZone = useTimeZone();
  const [phase, setPhase] = useState<"helper" | "pin">("helper");
  const help = <AskForHelp organizer={organizer} asker={{familyId, personId}} />;

  if (phase === "pin") {
    const save = lendKey.bind(null, familyId, value);
    return (
      <Screen key="pin">
        <MakePin top={<WelcomeSteps step={1} borrowed />} save={(pin) => {
          // the relative's PIN made, onboarding goes on to its next step
          beginMove("step");
          return save({}, pinForm(pin));
        }} footer={help} />
      </Screen>
    );
  }
  const helping = (
    <Screen key="helper" actions={help} lang={owner?.locale}>
      <WelcomeSteps step={1} borrowed />
      <div className="px-edge pt-8 pb-6">
        <HelpingKey name={name} typed={false} lend onHandOver={() => moveView("step", () => setPhase("pin"))}
          onBack={() => router.replace("/", owner && {locale: owner.locale})} />
      </div>
    </Screen>
  );
  if (!owner) return helping;
  // the PIN after the hand-over is the relative's own, in the key's language
  return (
    <NextIntlClientProvider locale={owner.locale} messages={owner.messages} timeZone={timeZone}>
      {helping}
    </NextIntlClientProvider>
  );
}
