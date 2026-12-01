"use client";

import Image from "next/image";
import {Actions} from "@/components/ui/actions";
import {useEffect, useRef, useState, useTransition, type ReactNode, type RefObject} from "react";
import {useFormatter, useTranslations} from "next-intl";
import {StatusEdge} from "@/components/ui/app-chrome";
import {Avatar} from "@/components/ui/avatar";
import {ErrorBlock} from "@/components/ui/blocks";
import {Button, TextButton} from "@/components/ui/button";
import {Card, IconDisc, stackRow, stackWords} from "@/components/ui/card";
import {cn} from "@/components/ui/cn";
import {Icon} from "@/components/ui/icon";
import {STITCH_CELL, StitchedText} from "@/components/ui/knit/stitched-text";
import {haptic} from "@/components/ui/motion/haptic";
import {KnitIn} from "@/components/ui/motion/knit-in";
import {PageTitle} from "@/components/ui/page-header";
import {Sheet} from "@/components/ui/sheet";
import {useRouter} from "@/i18n/navigation";
import type {KeyKind} from "@/server/auth/access";
import {activityDateFormat} from "../../sign-in/styles";
import type {AuthResult} from "../../sign-in/actions";
import {prepareKey, sentKey, type Prepared} from "../actions";

export type KeyPerson = {id: string; name: string; joined: boolean; sent: boolean; requestedAt?: string};
type PreparedKey = NonNullable<Prepared["key"]>;

function Feedback({state}: {state: AuthResult}) {
  const t = useTranslations("auth");
  if (state.error) return <ErrorBlock title={t(`feedback.${state.error}` as Parameters<typeof t>[0])} />;
  if (state.success) return <p role="status" className="text-center text-body font-semibold text-muted-ink">{t(`feedback.${state.success}` as Parameters<typeof t>[0])}</p>;
  return null;
}

/** One prepared key: the message on a track, how to send it, and the card details when it is for paper. */
function KeyPanel({person, prepared, pending, onShare, onWhatsapp, onMarkSent, onPrepare, onReplace, onPrint, feedback}: {
  person: KeyPerson; prepared: PreparedKey; pending: boolean; feedback: AuthResult;
  onShare: () => void; onWhatsapp: () => void; onMarkSent: () => void; onPrepare: (kind: KeyKind) => void; onReplace: () => void;
  onPrint: (opener: HTMLElement) => void;
}) {
  const t = useTranslations("auth");
  const k = useTranslations("draw.keys");
  const format = useFormatter();
  return (
    <div className="flex flex-col gap-3 pb-4">
      <div className="flex flex-col gap-1 rounded-[24px] bg-card-track px-[18px] py-4">
        <p className="text-body font-bold text-muted-ink">{k("yourMessage")}</p>
        <p className="text-body font-semibold [overflow-wrap:anywhere]">{prepared.message}</p>
      </div>
      {prepared.qr && (
        <div className="flex flex-col items-center gap-2 rounded-[24px] bg-snow-white p-4">
          <Image unoptimized src={prepared.qr} width={220} height={220} alt={t("keyQr")} className="max-[299px]:h-auto max-[299px]:max-w-full" />
          <p className="text-body font-semibold">{t("codeOnCard", {code: prepared.code})}</p>
          <p className="text-center text-body break-all text-muted-ink max-[299px]:break-normal">{t("familyAddressOnCard", {url: prepared.familyAddress})}</p>
        </div>
      )}
      {!prepared.qr && <p className="text-body text-muted-ink">{t("codeOnCard", {code: prepared.code})}</p>}
      <p className="text-body text-muted-ink">{t("expires", {at: format.dateTime(new Date(prepared.expiresAt), activityDateFormat)})}</p>
      {prepared.reused && <p role="status" className="text-body font-semibold text-muted-ink">{k("sameKey", {name: person.name})}</p>}
      <Button variant="card" icon="share" disabled={pending} onClick={onShare}>{t("send")}</Button>
      <p className="text-center text-body text-muted-ink">{k("shareHint", {name: person.name})}</p>
      <div className="flex flex-wrap justify-center gap-x-2">
        <a className="fge-press inline-flex min-h-12 items-center px-2 text-body font-semibold underline underline-offset-4"
          href={`https://wa.me/?text=${encodeURIComponent(prepared.message)}`} target="_blank" rel="noopener noreferrer" onClick={onWhatsapp}>
          {t("sendWhatsapp")}
        </a>
        <TextButton disabled={pending} onClick={onMarkSent}>{t("markSent")}</TextButton>
        {!person.joined && <TextButton disabled={pending} onClick={() => onPrepare("qr")}>{t("showQr")}</TextButton>}
        {!person.joined && <TextButton disabled={pending} onClick={() => onPrepare("print")}>{t("printCard")}</TextButton>}
        {prepared.qr && <TextButton disabled={pending} onClick={(event) => onPrint(event.currentTarget)}>{t("print")}</TextButton>}
      </div>
      {prepared.reused && (
        <div className="flex flex-col items-center gap-0.5 text-center">
          <TextButton disabled={pending} onClick={onReplace}>{k("replaceKey")}</TextButton>
          <p className="text-body text-muted-ink">{k("replaceHint")}</p>
        </div>
      )}
      <Feedback state={feedback} />
    </div>
  );
}

/**
 * Send keys: each person gets their own key in their own chat. A row prepares a key and opens it in
 * place; "Show QR" walks through everyone still waiting, one code at a time; "Print cards" lays out a
 * card for each of them.
 */
export function KeysList({people, helped}: {people: KeyPerson[]; helped: Array<{id: string; name: string; helper: string}>}) {
  const t = useTranslations("auth");
  const k = useTranslations("draw.keys");
  const ui = useTranslations("ui");
  const format = useFormatter();
  const router = useRouter();
  const [pending, transition] = useTransition();
  const [prepared, setPrepared] = useState<Record<string, Prepared>>({});
  const [shown, setShown] = useState<Record<string, Prepared>>({});
  const [feedback, setFeedback] = useState<Record<string, AuthResult>>({});
  const [sent, setSent] = useState<Set<string>>(() => new Set(people.filter(({sent}) => sent).map(({id}) => id)));
  const [reset, setReset] = useState<KeyPerson | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [printBatch, setPrintBatch] = useState<Array<{person: KeyPerson; prepared?: Prepared}> | null>(null);
  const overlayOpener = useRef<HTMLElement | null>(null);
  const sendAgain = useRef(new Map<string, HTMLButtonElement>());
  const closedRow = useRef<string | null>(null);
  const waiting = people.filter(({joined}) => !joined);
  const qrIndex = people.findIndex(({id}) => id === qr);
  const qrPerson = people[qrIndex];
  const nextQr = qrPerson && people.slice(qrIndex + 1).find(({joined}) => !joined);
  const printReady = !pending && !!printBatch?.length && printBatch.every(({prepared}) =>
    prepared?.key?.qr && prepared.key.code && prepared.key.familyAddress);

  useEffect(() => {
    if (pending || !closedRow.current) return;
    sendAgain.current.get(closedRow.current)?.focus({preventScroll: true});
    closedRow.current = null;
  }, [pending]);

  function prepare(person: KeyPerson, kind: KeyKind, into: "row" | "overlay" = "row", replace = false) {
    if (into === "row") setFeedback((all) => ({...all, [person.id]: {}}));
    transition(async () => {
      const result = await prepareKey(person.id, kind, replace);
      (into === "row" ? setPrepared : setShown)((all) => ({...all, [person.id]: result}));
      if (result.key) haptic("light");
    });
  }

  async function markSent(person: KeyPerson) {
    const key = prepared[person.id]?.key;
    if (!key) return;
    const result = await sentKey(key.id);
    setFeedback((all) => ({...all, [person.id]: result}));
    if (result.success) {
      haptic("success");
      setSent((all) => new Set(all).add(person.id));
      // a sent row closes: it reads Sent, with Send again, never Sent beside an open message and a Send button
      if (!person.joined) {
        setPrepared((all) => ({...all, [person.id]: {}}));
        closedRow.current = person.id;
      }
    }
  }

  function share(person: KeyPerson) {
    const key = prepared[person.id]?.key;
    if (!key) return;
    if (typeof navigator.share !== "function") {
      setFeedback((all) => ({...all, [person.id]: {error: "shareUnavailable"}}));
      return;
    }
    transition(async () => {
      try {
        await navigator.share({text: key.message});
      } catch (error) {
        if (!(error instanceof Error && error.name === "AbortError")) setFeedback((all) => ({...all, [person.id]: {error: "shareUnavailable"}}));
        return;
      }
      await markSent(person);
    });
  }

  function showQr(person: KeyPerson | undefined, opener?: HTMLElement) {
    if (opener) overlayOpener.current = opener;
    if (!person) {
      setQr(null);
      return;
    }
    setQr(person.id);
    prepare(person, "qr", "overlay");
  }

  function printAll(opener: HTMLElement) {
    overlayOpener.current = opener;
    setPrintBatch(waiting.map((person) => ({person})));
    transition(async () => {
      for (const person of waiting) {
        let result: Prepared;
        try {
          result = await prepareKey(person.id, "print", false, false);
        } catch {
          result = {error: "unavailable"};
        }
        setPrintBatch((batch) => batch?.map((card) => card.person.id === person.id ? {...card, prepared: result} : card) ?? null);
      }
      router.refresh();
    });
  }

  const panel = (person: KeyPerson) => {
    const key = prepared[person.id]?.key;
    if (!key) return null;
    return (
      <KeyPanel person={person} prepared={key} pending={pending} feedback={feedback[person.id] ?? {}}
        onShare={() => share(person)} onWhatsapp={() => transition(() => markSent(person))}
        onMarkSent={() => transition(() => markSent(person))} onPrepare={(kind) => prepare(person, kind)}
        onReplace={() => prepare(person, key.kind, "row", true)}
        onPrint={(opener) => {
          overlayOpener.current = opener;
          setPrintBatch([{person, prepared: {key}}]);
        }} />
    );
  };

  return (
    <>
      <div className="print:hidden">
      <KnitIn className="flex flex-col gap-3 px-edge pt-6">
        <Card flush className="px-5 py-1">
          <ul className="fge-rows flex flex-col">
            {people.map((person) => {
              const isSent = sent.has(person.id);
              const open = Boolean(prepared[person.id]?.key);
              const status = person.joined ? t("status.joined") : isSent ? t("status.sent") : k("notSentYet");
              return (
                <li key={person.id} id={`member-${person.id}`} className="flex flex-col">
                  <div className={cn("flex min-h-16 items-center gap-3.5 py-2", stackRow)}>
                    <Avatar name={person.name} size={44} />
                    <div className={cn("flex min-w-0 flex-1 flex-col", stackWords)}>
                      <h2 className="text-row-title break-words">{person.name}</h2>
                      <p className="text-body text-muted-ink">{status}</p>
                      {person.requestedAt && <p className="text-body font-semibold text-gold-ink">
                        {t("requestAt", {at: format.dateTime(new Date(person.requestedAt), activityDateFormat)})}</p>}
                      {person.joined && (
                        <Button variant={person.requestedAt ? "small" : "smallSoft"} icon="lock" disabled={pending} className="mt-1.5"
                          onClick={() => {
                            setPrepared((all) => ({...all, [person.id]: {}}));
                            setReset(person);
                          }}>{t("resetPin")}</Button>
                      )}
                    </div>
                    {/* one control per state: Send, then the open message (its own Send it), then ✓ Sent */}
                    {person.joined || open ? null : isSent ? (
                      <span className="flex items-center gap-1.5 rounded-pill bg-card-track px-3.5 py-2 text-body-strong text-pine">
                        <Icon name="check" size={18} strokeWidth={2.8} />{k("sentChip")}
                      </span>
                    ) : (
                      <Button variant="small" icon="share" className="self-center" disabled={pending}
                        onClick={() => prepare(person, "share")}>{t("prepareKey")}</Button>
                    )}
                  </div>
                  {isSent && !person.joined && !open && (
                    <TextButton className="-mt-2 self-start px-0 pl-[58px] text-muted-ink max-[299px]:mt-0 max-[299px]:pl-0" disabled={pending}
                      ref={(element) => {
                        if (!element) return;
                        sendAgain.current.set(person.id, element);
                        return () => { sendAgain.current.delete(person.id); };
                      }}
                      onClick={() => prepare(person, "share")}>{k("sendAgain")}</TextButton>
                  )}
                  {/* the closed row still confirms what just happened */}
                  {!person.joined && !open && feedback[person.id]?.success && (
                    <p role="status" className="pb-3 pl-[58px] text-body font-semibold text-muted-ink max-[299px]:pl-0">
                      {t(`feedback.${feedback[person.id].success}` as Parameters<typeof t>[0])}</p>
                  )}
                  {!person.joined && (prepared[person.id]?.error ? <Feedback state={prepared[person.id]} /> : panel(person))}
                  {person.joined && reset?.id === person.id && (
                    <Sheet open onClose={() => setReset(null)} title={k("resetTitle", {name: person.name})} closeLabel={ui("close")}>
                      <div className="flex flex-col gap-3">
                        <Line icon="lock">{k("resetOldPin")}</Line>
                        <Line icon="eye">{person.requestedAt
                          ? t("requestAt", {at: format.dateTime(new Date(person.requestedAt), activityDateFormat)})
                          : t("noResetRequest")}</Line>
                        <Line icon="gift">{t("resetConfirm")}</Line>
                      </div>
                      {prepared[person.id]?.key ? panel(person) : (
                        <>
                          <Button variant="card" icon="share" disabled={pending} onClick={() => prepare(person, "reset")}>{t("prepareReset")}</Button>
                          <Feedback state={prepared[person.id] ?? {}} />
                          <TextButton className="self-center" onClick={() => setReset(null)}>{k("cancel")}</TextButton>
                        </>
                      )}
                    </Sheet>
                  )}
                </li>
              );
            })}
            {helped.map(({id, name, helper}) => (
              <li key={id} className={cn("flex min-h-16 items-center gap-3.5 py-2", stackRow)}>
                <Avatar name={name} size={44} />
                <div className={cn("flex min-w-0 flex-1 flex-col", stackWords)}>
                  <p className="text-row-title break-words">{name}</p>
                  <p className="flex items-center gap-1.5 text-body text-muted-ink"><Icon name="phone" size={18} />{k("noPhoneHelps", {name: helper})}</p>
                </div>
              </li>
            ))}
          </ul>
        </Card>
        {waiting.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <Button variant="small" icon="qr" className="material-cream! text-oxblood!" onClick={(event) => showQr(waiting[0], event.currentTarget)}>{t("showQr")}</Button>
            <Button variant="small" icon="print" className="material-cream! text-oxblood!" disabled={pending} onClick={(event) => printAll(event.currentTarget)}>{k("printCards")}</Button>
          </div>
        )}
      </KnitIn>
      </div>

      {qrPerson && (
        <Overlay onClose={() => setQr(null)} backLabel={t("sendKeys")} opener={overlayOpener}
          action={<Button icon="arrow" onClick={() => showQr(nextQr)}>{nextQr ? k("nextPerson") : k("done")}</Button>}>
          <PageTitle title={k("qrTitle", {name: qrPerson.name})} lead={k("qrLead")} as="h2" />
          <div className="px-edge pt-6">
            <Card className="flex flex-col items-center gap-4 py-6">
              {shown[qrPerson.id]?.key?.qr ? (
                <Image unoptimized src={shown[qrPerson.id]!.key!.qr!} width={240} height={240} alt={t("keyQr")} className="rounded-[18px] max-[299px]:h-auto max-[299px]:max-w-full" />
              ) : shown[qrPerson.id]?.error ? <Feedback state={shown[qrPerson.id]} /> : (
                <div className="size-[240px] animate-pulse rounded-[18px] bg-card-track max-[299px]:aspect-square max-[299px]:h-auto max-[299px]:max-w-full" aria-busy="true" />
              )}
              <p className={cn("flex items-center gap-2.5 text-row-title max-[299px]:w-full", stackRow)}><Avatar name={qrPerson.name} size={40} /><span className={stackWords}>{k("keyFor", {name: qrPerson.name})}</span></p>
            </Card>
          </div>
        </Overlay>
      )}

      {printBatch && (
        <Overlay onClose={() => setPrintBatch(null)} backLabel={t("sendKeys")} opener={overlayOpener} printable
          action={<Button icon="print" disabled={!printReady} onClick={() => window.print()}>{k("printCount", {count: printBatch.length})}</Button>}>
          <div className="print:hidden">
            <PageTitle title={t("print")} as="h2" lead={k("printLead", {names: new Intl.ListFormat(undefined, {type: "conjunction"}).format(printBatch.map(({person}) => person.name))})} />
          </div>
          <ul className="grid grid-cols-2 gap-3 px-edge pt-6 pb-6 max-[299px]:grid-cols-1 print:grid-cols-3 print:gap-6">
            {printBatch.map(({person, prepared}) => {
              const key = prepared?.key;
              return (
                <li key={person.id} className="flex break-inside-avoid flex-col overflow-hidden rounded-[22px] bg-snow-white text-ink print:border print:border-black">
                  <div className="flex h-16 items-center justify-center bg-ink px-2">
                    <StitchedText text={person.name} cell={STITCH_CELL.pass * 0.7} className="max-w-full [&>svg]:h-auto [&>svg]:max-w-full" />
                  </div>
                  <div className="flex flex-col items-center gap-1.5 p-3 text-center">
                    {prepared?.error ? <Feedback state={prepared} /> : key?.qr ? <Image unoptimized src={key.qr} width={140} height={140} alt={t("keyQr")} /> : (
                      <div className="size-[140px] animate-pulse rounded-[14px] bg-card-track max-[299px]:aspect-square max-[299px]:h-auto max-[299px]:max-w-full" aria-busy="true" />
                    )}
                    <p className="text-label normal-case tracking-normal">{k("scanCard")}</p>
                    {key && <>
                      <p className="text-body-strong">{key.code}</p>
                      <p className="text-label break-all normal-case tracking-normal max-[299px]:break-normal">{t("familyAddressOnCard", {url: key.familyAddress})}</p>
                    </>}
                  </div>
                </li>
              );
            })}
          </ul>
        </Overlay>
      )}
    </>
  );
}

function Line({icon, children}: {icon: Parameters<typeof IconDisc>[0]["icon"]; children: ReactNode}) {
  return (
    <p className="flex items-start gap-3 text-body font-semibold">
      <Icon name={icon} size={22} strokeWidth={2.3} className="mt-0.5 shrink-0 text-pine" />
      <span>{children}</span>
    </p>
  );
}

/** A page pushed over Send keys (show a QR, print cards), with its own back disc. */
function Overlay({children, action, onClose, backLabel, opener, printable = false}: {
  children: ReactNode; action: ReactNode; onClose: () => void; backLabel: string; opener: RefObject<HTMLElement | null>; printable?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const previous = opener.current;
    element.showModal();
    element.querySelector<HTMLButtonElement>("button")?.focus({preventScroll: true});
    return () => {
      element.close();
      if (previous instanceof HTMLElement) previous.focus({preventScroll: true});
    };
  }, [opener]);
  return (
    <dialog ref={dialog} aria-label={backLabel} onCancel={(event) => { event.preventDefault(); onClose(); }}
      className={`fixed inset-0 m-0 mx-auto h-full max-h-none w-full max-w-[480px] scroll-pt-[calc(var(--safe-top)+var(--status-fade))] overflow-y-auto border-0 fge-ground p-0 text-snow-white [&::backdrop]:bg-transparent ${printable ? "print:static print:h-auto print:overflow-visible print:bg-white print:text-black" : "print:hidden"}`}>
      <StatusEdge scrollRef={dialog} className="print:hidden [--ground:var(--color-sweater-red)]" />
      <section className="flex min-h-full flex-col fge-arrive-one">
        <div className="flex items-center px-4 pt-[calc(8px+var(--safe-top))] print:hidden">
          <button type="button" onClick={onClose} className="fge-press inline-flex min-h-12 cursor-pointer items-center gap-2.5 rounded-pill pr-2">
            <span aria-hidden="true" className="inline-flex size-12 items-center justify-center rounded-full material-on-ground"><Icon name="back" size={24} strokeWidth={2.5} /></span>
            <span className="text-body font-semibold">{backLabel}</span>
          </button>
        </div>
        <div className="flex-1">{children}</div>
        <Actions className="sticky bottom-0 flex flex-col gap-2 px-edge pt-4 pb-[calc(34px+var(--safe-bottom))] print:hidden">{action}</Actions>
      </section>
    </dialog>
  );
}
