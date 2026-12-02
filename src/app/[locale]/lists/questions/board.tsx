"use client";

import {useTranslations} from "next-intl";
import {useEffect, useId, useRef, useState, useTransition} from "react";
import {Avatar} from "@/components/ui/avatar";
import {EmptyBlock, ErrorBlock} from "@/components/ui/blocks";
import {Button, TextButton} from "@/components/ui/button";
import {Card, Rows, Track} from "@/components/ui/card";
import {Chip, ChoiceChips} from "@/components/ui/chip";
import {Icon} from "@/components/ui/icon";
import {TextArea} from "@/components/ui/inputs";
import {haptic} from "@/components/ui/motion/haptic";
import {KnitIn} from "@/components/ui/motion/knit-in";
import {BackRow, PageTitle} from "@/components/ui/page-header";
import {Screen} from "@/components/ui/screen";
import {Sheet} from "@/components/ui/sheet";
import {toast} from "@/components/ui/toast";
import type {BoardQuestion, OwnQuestion, QuestionBoard} from "@/server/lists/questions";
import {answerQuestion, checkQuestion, postQuestion, removeQuestion, restoreQuestion} from "./actions";
import {runQuestionAction} from "./client-action";
import type {QuestionErrorKey} from "./results";

const IDEAS = ["size", "color", "have"] as const;

export function QuestionBoardScreen({board, askFor}: {board: QuestionBoard; askFor?: string}) {
  const t = useTranslations("questions");
  const lists = useTranslations("lists");
  const ui = useTranslations("ui");
  const [asking, setAsking] = useState(Boolean(askFor));
  // "Ask {name} a question" opens here with them picked; a reload or a later visit opens the board as usual
  useEffect(() => {
    if (askFor) window.history.replaceState(window.history.state, "", window.location.pathname);
  }, [askFor]);
  const waiting = board.own.waiting.filter(({waitingAnswer}) => !waitingAnswer);
  const ownShown = [...board.own.waiting.filter(({waitingAnswer}) => waitingAnswer), ...board.own.answered];
  const empty = !waiting.length && !ownShown.length && !board.people.length;
  return (
    <Screen back="/lists" name={t("title")} actions={board.askable.length > 0 && (
      <Button icon="message" onClick={() => setAsking(true)}>{t("ask")}</Button>
    )}>
      <BackRow href="/lists" parent={lists("familyLists")} backLabel={ui("back")} />
      <PageTitle title={t("title")} lead={t("boardLead")} />
      <p className="px-edge pt-2 text-body">{t("yearly")}</p>
      <KnitIn className="flex flex-col pb-6">
        {waiting.length > 0 && <AnswerCard key={waiting[0].id} question={waiting[0]} position={1} count={waiting.length} />}
        {ownShown.length > 0 && (
          <PersonGroup name={board.own.name} heading={t("yourQuestions")}>
            {ownShown.map((question) => <OwnAnswered key={question.id} question={question} />)}
          </PersonGroup>
        )}
        {board.people.map((person) => (
          <PersonGroup key={person.id} name={person.name}>
            {person.questions.map((question) => <Question key={question.id} question={question} name={person.name} />)}
          </PersonGroup>
        ))}
        {empty && (
          <div className="px-edge pt-6">
            <EmptyBlock title={t("emptyTitle")}>{board.askable.length ? t("emptyLead") : t("nobodyToAsk")}</EmptyBlock>
          </div>
        )}
      </KnitIn>
      {board.askable.length > 0 && (
        <AskSheet open={asking} onClose={() => setAsking(false)} people={board.askable} initial={askFor} />
      )}
    </Screen>
  );
}

function PersonGroup({name, heading, children}: {name: string; heading?: string; children: React.ReactNode}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 px-edge pt-6">
      <h2 id={id} className="flex items-center gap-3 text-section break-words">
        <Avatar name={name} size={44} on="ground" />
        <span className="min-w-0">{heading ?? name}</span>
      </h2>
      <Card className="py-1">
        <Rows as="ul">{children}</Rows>
      </Card>
    </section>
  );
}

function AnsweredToday() {
  const t = useTranslations("questions");
  return (
    <p className="flex items-center gap-2 text-body font-semibold">
      <Icon name="check" size={20} strokeWidth={2.4} />
      <span>{t("answeredToday")}</span>
    </p>
  );
}

/** Someone else's question, as everyone reads it. Only the person who asked it sees it marked as theirs. */
function Question({question, name}: {question: BoardQuestion; name: string}) {
  const t = useTranslations("questions");
  return (
    <li className="flex flex-col gap-2 py-4" data-question={question.answer === null ? "waiting" : "answered"}>
      <h3 className="text-row-title break-words">{question.text}</h3>
      {question.answer === null
        ? <p className="text-body text-muted-ink">{t("waiting", {name})}</p>
        : <Track className="text-body break-words">{question.answer}</Track>}
      {question.answeredToday && <AnsweredToday />}
      {question.mine && (
        <p className="flex items-center gap-2 text-body font-semibold text-pine" data-question-mine="">
          <Icon name="lock" size={18} strokeWidth={2.4} className="shrink-0" />
          <span>{t("mine")}</span>
        </p>
      )}
    </li>
  );
}

function useTakeOff() {
  const t = useTranslations("questions");
  const errors = useTranslations("questions.errors");
  const [pending, start] = useTransition();
  const takeOff = (id: string) => start(async () => {
    const result = await runQuestionAction(() => removeQuestion(id));
    if ("error" in result) {
      toast(errors(result.error));
      return;
    }
    haptic("success");
    toast({message: t("tookOff"), undo: () => {
      void runQuestionAction(() => restoreQuestion(id)).then((undone) => {
        if ("error" in undone) toast(errors(undone.error));
      });
    }});
  });
  return {takeOff, pending};
}

/** The owner answers one waiting question at a time, in a gold card at the top of the board, in their own words. */
function AnswerCard({question, position, count}: {question: OwnQuestion; position: number; count: number}) {
  const t = useTranslations("questions");
  const errors = useTranslations("questions.errors");
  const [text, setText] = useState("");
  const [error, setError] = useState<QuestionErrorKey | null>(null);
  const [sending, start] = useTransition();
  const {takeOff, pending: removing} = useTakeOff();
  const headingId = useId();
  const send = () => start(async () => {
    setError(null);
    const result = await runQuestionAction(() => answerQuestion(question.id, text));
    if ("error" in result) {
      setError(result.error);
      return;
    }
    haptic("success");
    toast(result.pending ? t("answerPending") : t("answerPosted"));
  });
  return (
    <section aria-labelledby={headingId} className="px-edge pt-5" data-answer-card="">
      <Card tone="next" className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-3 max-[299px]:flex-col max-[299px]:gap-1">
          <h2 id={headingId} className="text-card-title">{t("yourList")}</h2>
          <p className="text-label uppercase whitespace-nowrap">{t("position", {n: position, count})}</p>
        </div>
        <p className="text-card-title break-words" data-answer-question="">{question.text}</p>
        <p className="text-body text-gold-ink">{t("answerLead")}</p>
        <form className="flex flex-col gap-3" onSubmit={(event) => {
          event.preventDefault();
          send();
        }}>
          <TextArea label={t("answerLabel")} name="answer" required maxLength={500} rows={3} value={text} readOnly={sending}
            onChange={(event) => setText(event.target.value)} className="[&_textarea]:bg-snow-white" />
          {error && <ErrorBlock title={errors(error)} />}
          <Button type="submit" variant="card" icon="message" disabled={sending || !text.trim()} aria-disabled={sending}>
            {sending ? t("sending") : t("send")}
          </Button>
        </form>
        <TextButton className="self-center" disabled={removing} onClick={() => takeOff(question.id)}>{t("takeOff")}</TextButton>
      </Card>
    </section>
  );
}

/** A question on your own list that you answered: change the answer, or take the question off. */
function OwnAnswered({question}: {question: OwnQuestion}) {
  const t = useTranslations("questions");
  const errors = useTranslations("questions.errors");
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<QuestionErrorKey | null>(null);
  const [sending, start] = useTransition();
  const {takeOff, pending: removing} = useTakeOff();
  const save = () => start(async () => {
    setError(null);
    const result = await runQuestionAction(() => answerQuestion(question.id, text));
    if ("error" in result) {
      setError(result.error);
      return;
    }
    haptic("success");
    setEditing(false);
    toast(result.pending ? t("answerPending") : t("answerPosted"));
  });
  return (
    <li className="flex flex-col gap-2 py-4" data-question="own">
      <h3 className="text-row-title break-words">{question.text}</h3>
      {question.answer !== null && <Track className="text-body break-words">{question.answer}</Track>}
      {question.waitingAnswer && <p className="text-body text-muted-ink">{t("answerPending")}</p>}
      {question.answeredToday && question.answer !== null && <AnsweredToday />}
      {editing ? (
        <form className="flex flex-col gap-3 pt-1" onSubmit={(event) => {
          event.preventDefault();
          save();
        }}>
          <TextArea label={t("answerLabel")} name="answer" required maxLength={500} rows={3} value={text} readOnly={sending} autoFocus
            onChange={(event) => setText(event.target.value)} />
          {error && <ErrorBlock title={errors(error)} />}
          <Button type="submit" variant="card" icon="message" disabled={sending || !text.trim()}>
            {sending ? t("sending") : t("send")}
          </Button>
          <TextButton className="self-center" onClick={() => setEditing(false)}>{t("cancel")}</TextButton>
        </form>
      ) : (
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          <TextButton onClick={() => setEditing(true)}>{t("changeAnswer")}</TextButton>
          <TextButton disabled={removing} onClick={() => takeOff(question.id)}>{t("takeOff")}</TextButton>
        </div>
      )}
    </li>
  );
}

type Step = {kind: "ask"} | {kind: "check"; text: string; draft: string} | {kind: "failed"};

/**
 * Ask a question: whose list first, then your words, then the check, which shows how everyone will read it.
 * Nothing posts until "Post my question". Swiping the sheet away keeps your words for next time.
 */
function AskSheet({open, onClose, people, initial}: {
  open: boolean; onClose: () => void; people: Array<{id: string; name: string}>; initial?: string;
}) {
  const t = useTranslations("questions");
  const draw = useTranslations("draw");
  const errors = useTranslations("questions.errors");
  const ui = useTranslations("ui");
  const [ownerId, setOwnerId] = useState(initial ?? (people.length === 1 ? people[0].id : ""));
  const [text, setText] = useState("");
  const [step, setStep] = useState<Step>({kind: "ask"});
  const [error, setError] = useState<QuestionErrorKey | null>(null);
  const [working, start] = useTransition();
  const checkTitle = useRef<HTMLHeadingElement>(null);
  const owner = people.find(({id}) => id === ownerId);
  useEffect(() => {
    if (step.kind !== "check") return;
    // the check replaces the sheet's content: start it from the top, where the rewritten question is
    checkTitle.current?.closest("[data-sheet]")?.querySelector(".fge-sheet-content")?.scrollTo({top: 0});
    checkTitle.current?.focus({preventScroll: true});
  }, [step]);

  const check = () => start(async () => {
    setError(null);
    const result = await runQuestionAction(() => checkQuestion(ownerId, text));
    if ("checked" in result) setStep({kind: "check", ...result.checked});
    else if ("failed" in result) setStep({kind: "failed"});
    else setError(result.error);
  });
  const post = (draft: string) => start(async () => {
    setError(null);
    const result = await runQuestionAction(() => postQuestion(ownerId, draft));
    if ("error" in result) {
      setError(result.error);
      if (result.error === "expired") setStep({kind: "ask"});
      return;
    }
    haptic("success");
    const name = owner?.name ?? "";
    setText("");
    setStep({kind: "ask"});
    onClose();
    window.setTimeout(() => toast(t("posted", {name})), 280);
  });

  if (step.kind === "check") {
    return (
      <Sheet open={open} onClose={onClose} title={<span ref={checkTitle} tabIndex={-1} className="outline-none">{t("checkTitle")}</span>}
        closeLabel={ui("close")}>
        <p className="text-body text-muted-ink">{t("checkLead")}</p>
        <p role="status" className="sr-only">{t("notPosted")}</p>
        <Track className="text-card-title break-words"><span data-question-check="">{step.text}</span></Track>
        <p className="text-body font-bold">{t("anonymous")}</p>
        {error && <ErrorBlock title={errors(error)} />}
        <Button variant="card" icon="message" disabled={working} onClick={() => post(step.draft)}>
          {working ? t("posting") : t("post")}
        </Button>
        <TextButton className="self-center" disabled={working} onClick={() => setStep({kind: "ask"})}>{t("change")}</TextButton>
      </Sheet>
    );
  }
  return (
    <Sheet open={open} onClose={onClose} title={t("askTitle")} closeLabel={ui("close")}>
      {people.length > 1 && (
        <ChoiceChips legend={t("whose")} name="owner" value={ownerId} disabled={working} legendClassName="font-semibold text-muted-ink"
          options={people.map(({id, name}) => ({value: id, label: name}))} onChange={(value) => {
            setOwnerId(value);
            setError(null);
          }} />
      )}
      <p className="text-body text-muted-ink">{owner ? t("askLead", {name: owner.name}) : t("askLeadNone")}</p>
      <p className="text-body font-bold">{t("anonymous")}</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label={draw("person.suggestionsLabel")}>
        {IDEAS.map((key) => {
          const idea = draw(`person.suggestionText.${key}`);
          return (
            <Chip key={key} pressed={text === idea} onPressedChange={(on) => setText(on ? idea : "")}>
              {draw(`person.suggestions.${key}`)}
            </Chip>
          );
        })}
      </div>
      <form className="flex flex-col gap-3.5" onSubmit={(event) => {
        event.preventDefault();
        if (!ownerId) setError("pickPerson");
        else check();
      }}>
        <TextArea label={t("field")} hint={t("fieldHint")} name="text" required maxLength={500} rows={3} value={text}
          onChange={(event) => setText(event.target.value)} />
        {step.kind === "failed" && !working && (
          <div role="alert" className="flex flex-col gap-0.5">
            <p className="text-body font-bold">{t("failTitle")}</p>
            <p className="text-body text-muted-ink">{t("failLead")}</p>
          </div>
        )}
        {error && <ErrorBlock title={errors(error)} />}
        <Button type="submit" variant="card" icon="message" disabled={working || !text.trim()} aria-disabled={working}>
          {working ? t("checking") : step.kind === "failed" ? t("tryAgain") : t("check")}
        </Button>
        {working && <p role="status" className="sr-only">{t("checking")}</p>}
      </form>
    </Sheet>
  );
}
