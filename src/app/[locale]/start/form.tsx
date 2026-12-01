"use client";

import {useTranslations} from "next-intl";
import {useEffect, useId, useRef, useState, useSyncExternalStore, useTransition, type FormEvent, type ReactNode} from "react";
import {ErrorBlock} from "@/components/ui/blocks";
import {Button, TextButton, TextLink} from "@/components/ui/button";
import {Card} from "@/components/ui/card";
import {cn} from "@/components/ui/cn";
import {TextField} from "@/components/ui/inputs";
import {haptic} from "@/components/ui/motion/haptic";
import {moveView} from "@/components/ui/navigation";
import {PageTitle} from "@/components/ui/page-header";
import {hideWhileTyping, Screen} from "@/components/ui/screen";
import {startFamily, type AuthResult} from "../sign-in/actions";
import {tryAuthAction} from "../sign-in/client-action";
import {MakePin, pinForm} from "../sign-in/pin-screens";

/**
 * Starting a family, in the member's short steps rather than one long form: the organizer invitation code,
 * the family's name and yours, then the PIN on the members' keypad, made and typed once more. The matching
 * PIN creates the family and opens the Face ID offer, then setup. A wrong code or name found then goes back
 * to its step, keeping everything else and the PIN, so Continue there creates the family without asking again.
 */
type Step = "invite" | "names" | "pin";

const NAME_STEP: Readonly<Record<string, Step>> = {inviteInvalid: "invite", otherPerson: "invite", invalidName: "names"};

/** Keeps the field focused when the button is pressed, so the keyboard stays and nothing moves under the finger. */
const keepFocus = {onPointerDown: (event: {preventDefault(): void}) => event.preventDefault(),
  onMouseDown: (event: {preventDefault(): void}) => event.preventDefault()};

const subscribeToHydration = () => () => {};

export function StartForm({art}: {art: ReactNode}) {
  const t = useTranslations("auth");
  const setup = useTranslations("draw.setup");
  const id = useId();
  const [step, setStep] = useState<Step>("invite");
  const [invite, setInvite] = useState("");
  const [familyName, setFamilyName] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [madePin, setMadePin] = useState("");
  const [problem, setProblem] = useState<{step: Step; error: string} | null>(null);
  const [pending, start] = useTransition();
  // Until React can record input, the invite would disappear when the form step changes.
  const hydrated = useSyncExternalStore(subscribeToHydration, () => true, () => false);

  // a new step starts at the top, and a screen reader starts at its title. The title takes focus rather than a
  // field: focus that arrives after the server answers is outside the tap, so iOS would focus without a keyboard.
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    window.scrollTo(0, 0);
    const title = document.querySelector<HTMLElement>("main h1");
    title?.setAttribute("tabindex", "-1");
    title?.focus({preventScroll: true});
  }, [step]);

  function refuse(error: string, at: Step) {
    haptic("error");
    setProblem({step: at, error});
    setStep(at);
  }

  async function create(pin: string): Promise<AuthResult | void> {
    const data = pinForm(pin);
    data.set("invite", invite);
    data.set("familyName", familyName);
    data.set("displayName", displayName);
    // success redirects to the Face ID offer; MakePin names any other refusal under the slots
    const result = await startFamily({}, data);
    const back = result.error ? NAME_STEP[result.error] : undefined;
    if (!back) return result;
    setMadePin(pin);
    return refuse(result.error!, back);
  }

  function next(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step === "names" && (!familyName.trim() || !displayName.trim())) return refuse("invalidName", "names");
    setProblem(null);
    if (!madePin) return moveView("step", () => setStep(step === "names" ? "pin" : "names"));
    start(async () => {
      const result = await tryAuthAction(() => create(madePin));
      if (!result?.error) return;
      setMadePin("");
      refuse(result.error, step);
    });
  }

  if (step === "pin") {
    return (
      <Screen key="pin">
        <MakePin top={<div aria-hidden="true" className="h-6" />} save={create} saving={t("creatingFamily")}
          footer={<TextButton onClick={() => moveView("step-back", () => setStep("names"))} className="w-full text-snow-white">{t("back")}</TextButton>} />
      </Screen>
    );
  }

  const error = problem?.step === step ? problem.error : null;
  const names = step === "names";
  return (
    <Screen key={step} fit actions={<>
      <Button type="submit" form={id} icon="arrow" disabled={!hydrated || pending} {...keepFocus}>{t("continue")}</Button>
      {names
        ? <TextButton onClick={() => moveView("step-back", () => setStep("invite"))} className={cn("self-center text-snow-white", hideWhileTyping)}>{t("back")}</TextButton>
        : <TextLink href="/" transition="back" className={cn("self-center text-snow-white", hideWhileTyping)}>{t("back")}</TextLink>}
    </>}>
      {art}
      {/* typing: the lead steps aside and the gaps close up, so the fields and the button stay above the keyboard */}
      <PageTitle title={names ? t("familyStepTitle") : setup("startTitle")}
        className="pt-6 pointer-coarse:[main:has(input:focus)_&]:pt-4 pointer-coarse:[main:has(input:focus)_&_h1]:text-sheet-title" />
      <p className={cn("px-edge pt-2 text-lead text-snow-white", hideWhileTyping)}>{names ? t("familyStepLead") : setup("startLead")}</p>
      <form key={step} id={id} onSubmit={next}
        className="flex flex-col gap-3 px-edge pt-6 pb-4 pointer-coarse:[main:has(input:focus)_&]:pt-4 pointer-coarse:[main:has(input:focus)_&]:pb-0">
        <Card className="flex flex-col gap-4 pointer-coarse:[main:has(input:focus)_&]:gap-3 pointer-coarse:[main:has(input:focus)_&]:p-4">
          {names ? <>
            <TextField label={t("familyName")} name="familyName" value={familyName} onChange={(event) => setFamilyName(event.target.value)}
              maxLength={80} required placeholder={setup("familyPlaceholder")} enterKeyHint="next" />
            <TextField label={t("yourName")} name="displayName" value={displayName} onChange={(event) => setDisplayName(event.target.value)}
              maxLength={60} required autoComplete="given-name" enterKeyHint="go" />
          </> : (
            <TextField label={t("organizerInvite")} name="invite" value={invite} disabled={!hydrated} onChange={(event) => setInvite(event.target.value)}
              maxLength={128} required autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint="go" />
          )}
        </Card>
        {error && <ErrorBlock title={t(`feedback.${error}` as Parameters<typeof t>[0])}>{error === "inviteInvalid" ? t("inviteHelp") : undefined}</ErrorBlock>}
      </form>
    </Screen>
  );
}
