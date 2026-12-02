"use client";

import {useFormatter, useTranslations} from "next-intl";
import {useActionState, useEffect, useId, useRef, useState, useTransition, type ReactNode} from "react";
import {ErrorBlock} from "@/components/ui/blocks";
import {Button, ButtonLink, TextButton, TextLink} from "@/components/ui/button";
import {Card, IconDisc, OnlyYou, Track, Chevron, stackRow, stackWords} from "@/components/ui/card";
import {cn} from "@/components/ui/cn";
import {Chip} from "@/components/ui/chip";
import {Icon} from "@/components/ui/icon";
import {TextArea} from "@/components/ui/inputs";
import {BudgetMeasure, ItemCard, ItemPicture, NoPicture} from "@/components/ui/item-card";
import {STITCH_CELL, StitchedText} from "@/components/ui/knit/stitched-text";
import {ModeBanner, modeActionClass} from "@/components/ui/mode-banner";
import {DURATION} from "@/components/ui/motion/easing";
import {haptic} from "@/components/ui/motion/haptic";
import {KnitIn} from "@/components/ui/motion/knit-in";
import {prefersReducedMotion} from "@/components/ui/motion/reduced-motion";
import {UnravelReveal} from "@/components/ui/motion/unravel-reveal";
import {AppLink, moveView} from "@/components/ui/navigation";
import {BackRow, SectionHeading} from "@/components/ui/page-header";
import {Screen} from "@/components/ui/screen";
import {Sheet} from "@/components/ui/sheet";
import {toast} from "@/components/ui/toast";
import {useLocale} from "next-intl";
import {memberAction, readPersonList, reveal, type FormState, type MemberContext, type RevealState} from "./actions";
import {CopyLine} from "../lists/copy-line";
import type {OpenedPerson, PersonList} from "./person-list";

export type Outgoing = {id: string; text: string; answer: string | null};

type Person = {id: string; name: string; list?: PersonList; nudged?: boolean};

const SUGGESTIONS = ["size", "color", "have"] as const;
type Suggestion = (typeof SUGGESTIONS)[number];

/**
 * The exchange's reveal and person page; see README.md#run-an-exchange for the flow.
 * The `onboarding` contract below overrides the reveal's continuation.
 */
export function MemberPerson({context, seen, opened, canReport, canAsk, budget, outgoing, incoming, back, backLabel, name: screenName, answerHref, exchangeFacts, steps, onboarding}: {
  context: MemberContext;
  seen: boolean;
  /** Your person, already opened, when the page opens straight onto them. Each server render brings their latest list. */
  opened?: OpenedPerson | null;
  canReport: boolean;
  canAsk: boolean;
  /** The exchange budget in dollars, or null. */
  budget: number | null;
  outgoing: Outgoing[];
  /** Unanswered questions for you, and where to answer them. */
  incoming: string[];
  back: string;
  backLabel: string;
  /** What a back row on a page opened from here calls this one; see Screen. */
  name?: string;
  answerHref: string;
  /** The exchange's details, on your person's page under their list. */
  exchangeFacts?: ReactNode;
  steps?: ReactNode;
  /**
   * Onboarding's person step: once the name is knitted, the one button is the way on to the next step, in
   * place of "See {name}'s page" (their page waits on Home), and `skip` is offered only if the gift cannot
   * be opened. The step has no edge swipe back to Home.
   */
  onboarding?: {next: ReactNode; skip: ReactNode};
}) {
  const t = useTranslations("draw");
  const ui = useTranslations("ui");
  const questions = useTranslations("questions");
  const [view, setView] = useState<"reveal" | "person">(seen || opened ? "person" : "reveal");
  const [revealedPerson, setPerson] = useState<Person | null>(null);
  const person = view === "person" && opened && (!revealedPerson || opened.id === revealedPerson.id)
    ? {...revealedPerson, ...opened} : revealedPerson;
  // once the gift is open and the dye has spread, the whole screen is pine to its edges
  const [pine, setPine] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [, startReveal] = useTransition();
  const asked = useRef(false);
  const [ask, setAsk] = useState(false);
  const [report, setReport] = useState(false);
  const openedId = person?.id;
  // the page's own render already brings an opened person's latest list
  const fresh = opened && opened.id === openedId ? opened.list : undefined;
  useEffect(() => {
    if (!openedId || context.practice || fresh) return;
    let active = true;
    void readPersonList(openedId).then((list) => {
      if (active && list) setPerson((current) => current?.id === openedId ? {...current, list} : current);
    }).catch(() => {});
    return () => { active = false; };
  }, [context, openedId, fresh]);

  function open(then?: () => void) {
    if (asked.current) return;
    asked.current = true;
    setError(null);
    startReveal(async () => {
      let result: RevealState;
      try {
        result = await reveal(context);
      } catch {
        result = {error: t("errors.unavailable")};
      }
      if (result.error || !result.personName || !result.personId) {
        asked.current = false;
        setError(result.error ?? t("errors.unavailable"));
        return;
      }
      setPerson({id: result.personId, name: result.personName, list: result.list, nudged: result.nudged});
      then?.();
    });
  }

  if (view === "reveal") {
    const stage = (
      <>
        {steps}
        {incoming.length > 0 && (
          // a question for you can be answered before you open your own person
          <ModeBanner icon="message" action={<AppLink href={answerHref} transition="push" className={modeActionClass}>{t("person.answer")}</AppLink>}>
            {t("person.incomingCard")}
          </ModeBanner>
        )}
        <UnravelReveal key={attempt} fit name={person?.name ?? null} onStart={() => open()}
          onRevealed={() => window.setTimeout(() => setPine(true), prefersReducedMotion() ? 0 : DURATION.groundToPine)}
          labels={{
            ready: t("person.revealReady"), readyHint: t("person.revealReadyHint"),
            holding: t("person.revealHolding"), holdingHint: t("person.revealHoldingHint"), holdLonger: t("person.revealHoldLonger"),
            letGo: t("person.revealLetGo"), watching: t("person.revealWatching"), watchingHint: t("person.revealWatchingHint"),
            tapToOpen: t("person.revealTap"), gift: t("person.revealGift"), progress: t("person.revealProgress"),
            lead: t("person.lead"), onlyYou: t("person.onlyYou"),
          }}
          next={person && (onboarding?.next
            ?? <Button icon="arrow" onClick={() => moveView("step", () => setView("person"))}>{t("person.seePage", {name: person.name})}</Button>)} />
        {error && (
          <div className="absolute inset-x-edge top-[150px] z-10 flex flex-col gap-2">
            <ErrorBlock title={error} />
            <Button variant="outline" onClick={() => {
              setError(null);
              setAttempt((value) => value + 1);
            }}>{t("person.tryAgain")}</Button>
            {onboarding?.skip}
          </div>
        )}
      </>
    );
    return (
      // the reveal owns the screen and is one screen: the exchange's details wait on your person's page, and in
      // onboarding the way on is the one button the name brings, where every step puts its main button
      <Screen key="reveal" ground={pine ? "pine" : "red"} back={onboarding ? undefined : back} name={screenName}>
        {stage}
      </Screen>
    );
  }

  const name = person?.name;
  const list = fresh ?? person?.list;
  const empty = list && list.items.length === 0;
  const askLabel = name ? t("person.ask", {name}) : t("person.askAnonymous");
  // Questions live on lists now, for everyone to read: asking opens the family's questions with this person
  // picked. Practice keeps its own pretend asking.
  const askHref = !context.practice && person?.id ? `/lists/questions?ask=${encodeURIComponent(person.id)}` : undefined;
  const startAsk = askHref ? undefined : () => setAsk(true);
  const actions = canAsk && (name ? !empty : false) ? (
    <>
      {askHref
        ? <ButtonLink icon="message" href={askHref} transition="push" prefetch={false}>{askLabel}</ButtonLink>
        : <Button icon="message" onClick={() => setAsk(true)}>{askLabel}</Button>}
      <p className="text-center text-body">{askHref ? questions("anonymous") : t("person.askNote", {name: name ?? ""})}</p>
    </>
  ) : !name ? (
    <Button icon="gift" onClick={() => open()}>{t("reveal")}</Button>
  ) : undefined;
  return (
    <Screen key="person" ground="pine" back={back} name={screenName} actions={actions}>
      {steps}
      <BackRow href={back} parent={backLabel} backLabel={ui("back")}
        right={canReport && <TextButton className="text-snow-white" onClick={() => setReport(true)}>{t("report")}</TextButton>} />

      <header className="flex flex-col gap-2.5 px-edge pt-4" data-person-header="">
        {name ? (
          <h1 className="flex flex-col gap-2.5">
            <span className="text-body-strong">{t("person.lead")}</span>{" "}
            <StitchedText text={name} cell={STITCH_CELL.personPage} knit stepMs={4}
              className="max-w-full [&>svg]:h-auto [&>svg]:max-w-full" />
          </h1>
        ) : (
          <>
            <h1 className="text-title">{t("yourPerson")}</h1>
            <p className="text-lead">{t("person.hiddenHint")}</p>
          </>
        )}
        <OnlyYou>{t("person.onlyYou")}</OnlyYou>
        {error && <ErrorBlock title={error} />}
      </header>

      <KnitIn className="flex flex-col gap-3 px-edge pt-5 pb-6">
        {list && <AboutCard list={list} />}
        {outgoing.map((question, index) => (
          <QuestionCard key={question.id} question={question} name={name}
            askHref={canAsk && name && index === outgoing.length - 1 && question.answer !== null ? askHref : undefined}
            onAskAnother={canAsk && name && index === outgoing.length - 1 && question.answer !== null ? startAsk : undefined} />
        ))}
        {incoming.length > 0 && (
          <AppLink href={answerHref} transition="push" className="fge-press block rounded-card">
            <Card as="span" className={cn("flex flex-row items-center gap-3.5 py-4", stackRow)}>
              <IconDisc icon="message" />
              <span className={cn("flex min-w-0 flex-1 flex-col", stackWords)}>
                <span className="text-card-title">{t("person.incomingCard")}</span>
                <span className="text-body text-muted-ink">{t("person.incomingCount", {count: incoming.length})}</span>
                <span className="text-body break-words text-muted-ink">“{incoming[0]}”</span>
              </span>
              <Chevron />
            </Card>
          </AppLink>
        )}
      </KnitIn>

      {name && list && <PersonListSection name={name} id={person!.id} exchangeId={context.practice ? undefined : context.id} list={list} budget={budget} nudged={person?.nudged}
        onAsk={canAsk ? startAsk : undefined} askHref={canAsk ? askHref : undefined} />}
      {exchangeFacts}

      {canAsk && !askHref && <AskSheet open={ask} onClose={() => setAsk(false)} context={context} name={name} />}
      {canReport && <ReportSheet open={report} onClose={() => setReport(false)} context={context} name={name} />}
    </Screen>
  );
}

function PersonListSection({name, id, list, budget, nudged, onAsk, askHref, exchangeId}: {
  name: string; id: string; list: PersonList; budget: number | null; nudged?: boolean; onAsk?: () => void; askHref?: string; exchangeId?: string;
}) {
  const t = useTranslations("draw");
  const format = useFormatter();
  const locale = useLocale();
  const money = (amount: number) => format.number(amount, {style: "currency", currency: "USD", minimumFractionDigits: Number.isInteger(amount) ? 0 : 2});
  const count = list.items.length;
  return (
    // an empty list is said once, by the card that asks for ideas; the wishlist link is for marking what you get
    <section aria-labelledby="person-list" className="flex flex-col pb-6">
      <SectionHeading title={<span id="person-list">{t("person.listTitle", {name})}</span>}
        count={count ? t("person.count", {count}) : undefined} className="pt-1" />
      {count === 0 ? (
        <div className="px-edge">
          <Card tone="next" className="flex flex-col gap-1">
            <h3 className="text-card-title">{t("person.emptyTitle", {name})}</h3>
            <p className="pb-3 text-body text-gold-ink">{nudged ? t("person.emptyHintNudge") : t("person.emptyHint")}</p>
            {askHref
              ? <ButtonLink variant="card" icon="message" href={askHref} transition="push" prefetch={false}>{t("person.askForIdeas", {name})}</ButtonLink>
              : onAsk && <Button variant="card" icon="message" onClick={onAsk}>{t("person.askForIdeas", {name})}</Button>}
          </Card>
        </div>
      ) : (
        <KnitIn as="ul" className="flex flex-col gap-3 px-edge">
          {list.items.map((item) => {
            const price = item.price === null ? null : Number(item.price);
            return (
              <ItemCard key={item.id} as="li" title={item.title}
                picture={item.photo ? <ItemPicture src={`/${locale}/lists/photo/${item.id}/${item.photo}`} /> : <NoPicture camera={false} />}
                store={item.store ?? undefined}
                price={item.store && price !== null ? money(price) : undefined}
                details={<>
                  {!item.store && price !== null && <p className="text-body font-bold">{money(price)}</p>}
                  {price !== null && budget !== null && budget > 0 && (
                    <BudgetMeasure price={price} budget={budget}
                      underLabel={t("person.budgetUnder", {budget: money(budget)})} overLabel={t("person.budgetOver", {budget: money(budget)})} />
                  )}
                  {list.addsTo && <CopyLine ownerId={id} item={item} addsTo={list.addsTo} exchangeId={exchangeId} />}
                </>}
                note={item.note ?? undefined} />
            );
          })}
        </KnitIn>
      )}
      {count > 0 && (
        <div className="flex justify-center px-edge pt-3">
          <TextLink href={`/lists/${id}`} transition="push" prefetch={false} className="text-snow-white">
            {t("viewWishlist", {name})}
          </TextLink>
        </div>
      )}
    </section>
  );
}

/** Their sizes and About me, on a yarn-white card at the top of their page: said plainly even when there is nothing yet. */
function AboutCard({list}: {list: PersonList}) {
  const lists = useTranslations("lists");
  const row = "flex items-start gap-2.5";
  return (
    <Card className="flex flex-col gap-3 py-4" data-person-about="">
      <div className={row}>
        <Icon name="shirt" size={22} className="mt-0.5 shrink-0 text-pine max-[299px]:hidden" />
        <p className="flex min-w-0 flex-col">
          <span className="text-body text-muted-ink">{lists("sizes")}</span>
          <span className="text-body-strong break-words">{list.sizes ?? lists("noSizes")}</span>
        </p>
      </div>
      <div className={row}>
        <Icon name="heart" size={22} className="mt-0.5 shrink-0 text-pine max-[299px]:hidden" />
        <dl className="flex min-w-0 flex-col gap-1.5" aria-label={lists("about")}>
          {list.about.length ? list.about.map(({field, value}) => (
            <div key={field} className="flex flex-col">
              <dt className="text-body text-muted-ink">{lists(`aboutField.${field}`)}</dt>
              <dd className="text-body-strong break-words whitespace-pre-wrap">{value}</dd>
            </div>
          )) : (
            <div className="flex flex-col">
              <dt className="text-body text-muted-ink">{lists("about")}</dt>
              <dd className="text-body-strong">{lists("noAbout")}</dd>
            </div>
          )}
        </dl>
      </div>
    </Card>
  );
}

function QuestionCard({question, name, onAskAnother, askHref}: {question: Outgoing; name?: string; onAskAnother?: () => void; askHref?: string}) {
  const t = useTranslations("draw");
  if (question.answer === null) {
    return (
      <Card className="flex flex-col gap-3" data-question="waiting">
        <div className={cn("flex items-start gap-3.5", stackRow)}>
          <IconDisc icon="message" tone="pine" />
          <div className={cn("flex min-w-0 flex-col", stackWords)}>
            <p className="text-card-title">{name ? t("person.sentTo", {name}) : t("person.sentToAnonymous")}</p>
            <p className="text-body text-muted-ink">{t("person.sentHint")}</p>
          </div>
        </div>
        <Track className="text-body font-semibold break-words whitespace-pre-wrap">“{question.text}”</Track>
      </Card>
    );
  }
  return (
    <Card className="flex flex-col gap-2" data-question="answered">
      <p className={cn("flex items-center gap-2 text-card-title", stackRow)}><Icon name="message" size={22} className="text-pine" />
        <span className={stackWords}>{name ? t("person.answeredBy", {name}) : t("person.answeredAnonymous")}</span></p>
      <p className="text-body break-words whitespace-pre-wrap text-muted-ink">{t("person.youAsked", {text: question.text})}</p>
      <Track className="text-body-strong break-words whitespace-pre-wrap">{question.answer}</Track>
      {askHref
        ? <ButtonLink variant="card" icon="message" className="mt-2" href={askHref} transition="push" prefetch={false}>{t("person.askAnother")}</ButtonLink>
        : onAskAnother && <Button variant="card" icon="message" className="mt-2" onClick={onAskAnother}>{t("person.askAnother")}</Button>}
    </Card>
  );
}

function AskSheet({open, onClose, context, name}: {open: boolean; onClose: () => void; context: MemberContext; name?: string}) {
  const t = useTranslations("draw");
  const ui = useTranslations("ui");
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<Suggestion | null>(null);
  const suggestionFor = (value: string) => SUGGESTIONS.find((key) => value === t(`person.suggestionText.${key}`)) ?? null;
  const [state, submit, pending] = useActionState(
    (previous: FormState, data: FormData) => memberAction(context, {kind: "ask"}, previous, data), {});
  const id = useId();
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (!state.feedback) return;
    haptic("success");
    close.current();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the sent question is cleared for the next one
    setText("");
    setPicked(null);
    window.setTimeout(() => toast(state.feedback!), 280);
  }, [state]);
  return (
    <Sheet open={open} onClose={onClose} title={name ? t("person.askSheet", {name}) : t("askTitle")} closeLabel={ui("close")}>
      <p className="text-body text-muted-ink">{t("person.askSheetLead")}</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label={t("person.suggestionsLabel")}>
        {SUGGESTIONS.map((key) => (
          <Chip key={key} pressed={picked === key} onPressedChange={(on) => {
            setPicked(on ? key : null);
            if (on) setText(t(`person.suggestionText.${key}`));
          }}>{t(`person.suggestions.${key}`)}</Chip>
        ))}
      </div>
      <form id={id} action={submit} className="flex flex-col gap-3.5">
        {/* the idea, not its words: the reader sees it in their own language */}
        <input type="hidden" name="suggestion" value={suggestionFor(text) ?? ""} />
        <TextArea label={t("askLabel")} hint={t("person.askLanguageNote")} name="text" required maxLength={500} rows={3} value={text}
          onChange={(event) => {
            setText(event.target.value);
            setPicked(suggestionFor(event.target.value));
          }} />
        {state.error && <ErrorBlock title={state.error} />}
        <Button type="submit" variant="card" icon="message" disabled={pending}>{t("askButton")}</Button>
      </form>
    </Sheet>
  );
}

function ReportSheet({open, onClose, context, name}: {open: boolean; onClose: () => void; context: MemberContext; name?: string}) {
  const t = useTranslations("draw");
  const ui = useTranslations("ui");
  // on success the action moves on to "Fixing it quietly"
  const [state, submit, pending] = useActionState(
    (previous: FormState, data: FormData) => memberAction(context, {kind: "report"}, previous, data), {});
  return (
    <Sheet open={open} onClose={onClose} title={name ? t("person.reportTitle", {name}) : t("person.reportTitleAnonymous")} closeLabel={ui("close")}>
      <p className="text-body text-muted-ink">{t("reportHelp")} {t("person.reportLead")}</p>
      <form action={submit} className="flex flex-col gap-3">
        {state.error && <ErrorBlock title={state.error} />}
        <Button type="submit" variant="card" icon="shuffle" disabled={pending}>{t("reportButton")}</Button>
      </form>
      <TextButton onClick={onClose} className="self-center">{t("person.neverMind")}</TextButton>
    </Sheet>
  );
}
