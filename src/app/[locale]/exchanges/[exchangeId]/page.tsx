import {getLocale, getTranslations} from "next-intl/server";
import {SectionHeading} from "@/components/ui/page-header";
import {requireViewer} from "@/server/auth";
import {DrawError, listOwnQuestions, memberDrawStatus} from "@/server/draw";
import {AnswerScreen} from "../answer";
import {DrawRecovery, drawPage, ExchangeFacts, FixedScreen, PersonStatusScreen} from "../components";
import {MemberPerson} from "../person";
import {loadOpenedPerson} from "../person-list";
import {SeasonWrap} from "../season-wrap";

export default async function MemberExchangePage({params, searchParams}: {
  params: Promise<{exchangeId: string}>;
  /** `open`: from Home's or Family's pass, which already shows your person, so the page opens straight onto them. */
  searchParams: Promise<{answer?: string; fixed?: string; open?: string}>;
}) {
  const viewer = await requireViewer();
  const {exchangeId} = await params;
  const {answer, fixed, open} = await searchParams;
  const t = await getTranslations("draw");
  const organizer = viewer.isOrganizer && viewer.actingAs === viewer.personId;
  const state = await drawPage(memberDrawStatus(viewer, exchangeId));
  if (state instanceof DrawError) return <DrawRecovery error={state} manageId={organizer ? exchangeId : undefined} />;
  if (state.status === "closed") return <SeasonWrap name={state.exchange.name} />;
  if (state.status !== "ready") return <PersonStatusScreen status={state.status} details={state.exchange} />;
  const context = {id: state.exchange.id, subject: viewer.actingAs, version: state.exchange.version};
  const questions = await drawPage(listOwnQuestions(viewer, exchangeId, (await getLocale()) === "es" ? "es" : "en"));
  if (questions instanceof DrawError) return <DrawRecovery error={questions} manageId={organizer ? exchangeId : undefined} />;
  const current = questions.version === context.version;
  const self = `/exchanges/${exchangeId}`;

  if (answer) {
    return <AnswerScreen key={`${context.subject}/${context.version}`} context={context} back={self} backLabel={t("yourPerson")}
      questions={current ? questions.incoming : []} />;
  }
  if (fixed && !state.seen) return <FixedScreen href={self} />;
  const opened = open && state.seen ? await loadOpenedPerson(viewer, exchangeId, context.version) : null;
  return (
    <MemberPerson key={`${context.subject}/${context.version}`} context={context} seen={state.seen} opened={opened} canReport={state.canReport}
      canAsk={state.seen} budget={state.exchange.budgetAmount === null ? null : Number(state.exchange.budgetAmount)}
      outgoing={current && state.seen ? questions.outgoing : []}
      incoming={current ? questions.incoming.filter(({answered}) => !answered).map(({text}) => text) : []}
      back="/" backLabel={t("person.backHome")} name={t("yourPerson")} answerHref={`${self}?answer=1`}
      exchangeFacts={<section aria-label={t("detailsTitle")} className="pb-6">
        <SectionHeading title={t("detailsTitle")} />
        <div className="px-edge pt-3"><ExchangeFacts details={state.exchange} /></div>
      </section>} />
  );
}
