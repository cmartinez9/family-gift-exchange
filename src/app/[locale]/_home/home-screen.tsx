import {getFormatter, getTranslations} from "next-intl/server";
import {Avatar, YouButton} from "@/components/ui/avatar";
import {ButtonLink} from "@/components/ui/button";
import {Card, Chevron, IconDisc, ListRow, Rows, stackRow, stackWords} from "@/components/ui/card";
import {cn} from "@/components/ui/cn";
import {Countdown} from "@/components/ui/countdown";
import {FairIsleBand} from "@/components/ui/knit/knit-svg";
import {KnitIn} from "@/components/ui/motion/knit-in";
import {AppLink} from "@/components/ui/navigation";
import {HomeTop} from "@/components/ui/page-header";
import {Pass} from "@/components/ui/pass";
import {Screen} from "@/components/ui/screen";
import type {Viewer} from "@/server/auth";
import {unsentKeys, waitingPinResets} from "@/server/auth/families";
import {closeSetup, setupState} from "@/server/auth/home-screen";
import {homeScreenDone} from "@/components/home-screen/added";
import {withFamily} from "@/server/db/client";
import {myPerson, unansweredQuestionCount} from "@/server/draw";
import {getClosedSeason, getListExchangeCard, listFamilyWishlists} from "@/server/lists";
import {getGettingList} from "@/server/lists/claims";
import {questionSummary, waitingOnHelpedLists} from "@/server/lists/questions";
import {schedulePushDelivery} from "@/server/messages/delivery";
import {listNotifications} from "@/server/messages/inbox";
import {daysUntilInExchangeCalendar} from "@/server/messages/calendar";
import type {Template} from "@/server/messages/templates";
import {tabHrefs} from "../lists/tabs";
import {HomeHeader} from "./home-header";
import {homeNextStep} from "./next-step";
import {OfflineNotice} from "./offline-notice";
import {SetupCard} from "./setup-card";

/** Notices about the season itself, which a closed season makes old news. */
function seasonNews(template: Template) {
  switch (template) {
    case "practice-reminder":
    case "names-drawn":
    case "list-reminder":
    case "plans-changed":
    case "draw-redrawn":
    case "exchange-details-changed":
    case "participation-cancelled":
    case "exchange-closed":
    case "gift-day-reminder":
    case "budget-changed":
    case "question-asked":
    case "question-answered":
    case "list-nudge":
    case "sizes-nudge":
    case "list-sizes-nudge":
    case "person-nudge":
      return true;
    default:
      return false;
  }
}

/**
 * Home: the season and you at the top, the stitched countdown, your person's pass first, then at most one
 * gold card for the one thing to do now, then quiet rows for what is yours. Once the season is closed and
 * no new one is open, it says so in its own card that opens the wrap, and older notices about the season
 * no longer take the gold card.
 */
export async function HomeScreen({viewer}: {viewer: Viewer}) {
  const [members, exchange, closed, getting, notices, [pinResets, unsent, setup], asked, t, lists, tabs, format, draw, wrap, questionWords] = await Promise.all([
    listFamilyWishlists(viewer), getListExchangeCard(viewer), getClosedSeason(viewer), getGettingList(viewer),
    listNotifications(viewer),
    withFamily(viewer.familyId, async (tx) => [
      await waitingPinResets(tx, viewer), await unsentKeys(tx, viewer, new Date()), await setupState(tx, viewer),
    ] as const),
    questionSummary(viewer),
    getTranslations("homeScreen"), getTranslations("lists"), getTranslations("ui.tabs"), getFormatter(),
    getTranslations("draw"), getTranslations("season"), getTranslations("questions"),
  ]);
  // a question's notice to its list's owner is held back a while; one that has come due goes out now
  schedulePushDelivery(viewer.familyId);
  const assignment = exchange ? await myPerson(viewer, exchange.id) : null;
  // this season's private questions from the person who has you stay answerable until the exchange closes
  const privateQuestions = exchange && assignment ? await unansweredQuestionCount(viewer, exchange.id) : 0;
  const questions = asked.waitingForYou + privateQuestions;
  const recipientId = assignment?.recipientId;
  const me = members.find(({id}) => id === viewer.personId);
  const listOwner = members.find(({id}) => id === viewer.actingAs);
  const recipient = members.find(({id}) => id === recipientId);
  const helped = members.filter(({helperId}) => helperId === viewer.personId);
  const helpedWaiting = await waitingOnHelpedLists(viewer, helped.map(({id}) => id));
  const now = new Date();
  const season = (exchange?.name ?? closed?.name ?? t("season", {year: now.getUTCFullYear()})).split(/\s+/);
  const days = exchange?.giftDay ? daysUntilInExchangeCalendar(exchange.giftDay, now) : null;
  const giftDay = exchange?.giftDay ? new Date(`${exchange.giftDay}T00:00:00Z`) : null;
  const line = giftDay && [
    format.dateTime(giftDay, {weekday: "long", month: "short", day: "numeric", timeZone: "UTC"}),
    exchange?.place,
  ].filter(Boolean).join(" · ");
  const money = (amount: string) => format.number(Number(amount), {style: "currency", currency: "USD"});
  const wrapped = getting.filter((item) => item.wrapped).length;
  const listEmpty = (listOwner?.itemCount ?? 0) === 0;
  const unread = notices.filter(({isRead}) => !isRead);
  const nextNotice = closed ? unread.find(({template}) => !seasonNews(template)) : unread[0];
  // "Finish setting up" stays until list, sizes and home screen are all done, or it is put away
  const setupDone = !listEmpty && setup.sizes && homeScreenDone(setup);
  if (setupDone && !setup.closed) await withFamily(viewer.familyId, (tx) => closeSetup(tx, viewer, now));
  const setupOpen = !setup.closed && !setupDone;
  const next = homeNextStep({
    pinResets: pinResets.length, questions, unsentKeys: unsent.length, setup: setupOpen, listEmpty, unread: nextNotice ? 1 : 0,
  });
  const [firstReset] = pinResets;

  return (
    <Screen tab="home" tabHrefs={tabHrefs(viewer)} name={tabs("home")}>
      <h1 className="sr-only">{tabs("home")}</h1>
      <OfflineNotice message={t("offline")} back={t("backOnline")} />
      <HomeTop season={season} you={<YouButton href="/account" name={me?.name ?? "?"} label={t("you")}
        newLabel={t("somethingNew")} hasNew={unread.length > 0} />} />
      {days !== null && days >= 0 && (
        <HomeHeader>
          <div className="pt-2 max-[299px]:pt-0">
            <Countdown days={days} unit={t("daysTo", {count: days})} line={line || undefined} today={t("today")} knit />
          </div>
          {/* at the largest text size the header is compact, without the band, so the first card starts on the first screen */}
          <div className="pt-4 max-[299px]:hidden"><FairIsleBand kind="zig" cell={4.6} /></div>
        </HomeHeader>
      )}
      <KnitIn variant="home" className="flex flex-col gap-card-gap px-edge pt-4 pb-6">
        {exchange && assignment && !recipientId && (
          <ButtonLink href={`/exchanges/${exchange.id}`} prefetch={false} transition="push">{draw("reveal")}</ButtonLink>
        )}
        {exchange && recipient && (
          // your person's one page, opened straight onto them: the pass already shows who they are
          <Pass name={recipient.name} lead={lists("passLead")} onlyYou={lists("onlyYou")} href={`/exchanges/${exchange.id}`}
            openLabel={lists("openPerson", {name: recipient.name})}
            budget={exchange?.budgetAmount ? money(exchange.budgetAmount) : undefined} />
        )}
        {closed && (
          <AppLink href={`/exchanges/${closed.id}`} transition="push" className="fge-press block rounded-card" data-season="closed">
            <Card as="span" className={cn("flex-row items-center gap-3.5 py-5 pr-4 pl-4", stackRow)}>
              <IconDisc icon="gift" tone="pine" />
              <span className={cn("flex min-w-0 flex-1 flex-col", stackWords)}>
                <span className="text-card-title">{wrap("wrapTitle")}</span>
                <span className="text-body text-muted-ink">{wrap("wrapLead", {name: closed.name})}</span>
              </span>
              <Chevron />
            </Card>
          </AppLink>
        )}
        {next === "pinReset" ? (
          // someone is locked out: the organizer's next step comes before their own list
          <Card tone="next">
            <h2 className="text-card-title break-words">{t("resetTitle", {count: pinResets.length, name: firstReset.name})}</h2>
            <p className="pt-0.5 text-body text-gold-ink">{t("resetLead")}</p>
            <ButtonLink variant="card" icon="lock" transition="push" className="mt-3.5"
              href={pinResets.length === 1 ? `/family/keys#member-${firstReset.personId}` : "/family/keys#requests"}>
              {t("resetButton", {count: pinResets.length, name: firstReset.name})}
            </ButtonLink>
          </Card>
        ) : next === "question" && asked.waitingForYou > 0 ? (
          // someone asked about your list; Home never says who. The board opens at your first waiting question.
          <Card tone="next" data-home-question="list">
            <h2 className="text-card-title">{t("questionTitle")}</h2>
            <p className="pt-0.5 text-body text-gold-ink">{questionWords("homeLead", {count: asked.waitingForYou})}</p>
            <ButtonLink variant="card" icon="message" href="/lists/questions" transition="push" className="mt-3.5">
              {t("questionButton")}
            </ButtonLink>
          </Card>
        ) : next === "question" && exchange ? (
          // the person who has you asked something before questions moved to lists; Home never says who
          <Card tone="next">
            <h2 className="text-card-title">{t("questionTitle")}</h2>
            <p className="pt-0.5 text-body text-gold-ink">{t("questionLead", {count: privateQuestions})}</p>
            <ButtonLink variant="card" icon="message" href={`/exchanges/${exchange.id}?answer=1`} prefetch={false} transition="push"
              className="mt-3.5">
              {t("questionButton")}
            </ButtonLink>
          </Card>
        ) : next === "keys" ? (
          // names are drawn and someone is still waiting for their key: Send keys picks up where the organizer left off
          <Card tone="next">
            <h2 className="text-card-title break-words">{t("keysTitle", {count: unsent.length, name: unsent[0].name})}</h2>
            <p className="pt-0.5 text-body text-gold-ink">{t("keysLead")}</p>
            <ButtonLink variant="card" icon="share" href="/family/keys" transition="push" className="mt-3.5">
              {t("keysButton")}
            </ButtonLink>
          </Card>
        ) : next === "setup" ? (
          <SetupCard key={viewer.actingAs} actingAs={viewer.actingAs} list={!listEmpty} sizes={setup.sizes} said={setup.said} iconSignIn={setup.iconSignIn}
            listHref={`/lists/${viewer.actingAs}`} sizesHref={`/lists/${viewer.actingAs}/profile`} familyId={viewer.familyId} />
        ) : next === "list" ? (
          <Card tone="next">
            <h2 className="text-card-title">{t("listTitle")}</h2>
            <p className="pt-0.5 text-body text-gold-ink">{t("listLead")}</p>
            <ButtonLink variant="card" icon="plus" href={`/lists/${viewer.actingAs}`} transition="tab" className="mt-3.5">
              {t("listButton")}
            </ButtonLink>
          </Card>
        ) : next === "notice" && nextNotice ? (
          // a notice that needs you is the next step; the inbox reads it
          <AppLink href="/notifications" transition="push" className="fge-press block rounded-card">
            <Card tone="next" as="span" className={cn("flex-row items-center gap-3.5 py-5 pr-4 pl-4", stackRow)}>
              <IconDisc icon="message" />
              <span className={cn("flex min-w-0 flex-1 flex-col", stackWords)}>
                <span className="text-card-title" lang={nextNotice.language}>{nextNotice.title}</span>
                <span className="text-body text-gold-ink">{t("tapToRead")}</span>
              </span>
              <Chevron />
            </Card>
          </AppLink>
        ) : null}
        {(getting.length > 0 || helped.length > 0) && (
          <Card flush className="px-[18px] py-1">
            <Rows as="ul">
              {getting.length > 0 && (
                <li>
                  <AppLink href="/lists/getting" transition="push" className="fge-press block rounded-[24px]">
                    <ListRow as="span" lead={<IconDisc icon="gift" tone="pine" />} title={lists("getting")}
                      sub={lists("gettingSummary", {count: getting.length, wrapped})} trail={<Chevron />} className="min-h-[76px]" />
                  </AppLink>
                </li>
              )}
              {helped.map((person) => (
                <li key={person.id}>
                  <AppLink href={`/lists/${person.id}`} transition="push" className="fge-press block rounded-[24px]">
                    <ListRow as="span" lead={<Avatar name={person.name} />} title={t("youHelp", {name: person.name})}
                      sub={[lists("itemCount", {count: person.itemCount}),
                        helpedWaiting.get(person.id) ? questionWords("waitingCount", {count: helpedWaiting.get(person.id)!}) : null]
                        .filter(Boolean).join(" · ")} trail={<Chevron />} className="min-h-[76px]" />
                  </AppLink>
                </li>
              ))}
            </Rows>
          </Card>
        )}
      </KnitIn>
    </Screen>
  );
}
