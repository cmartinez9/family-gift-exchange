import type {ReactNode} from "react";
import {getFormatter, getLocale, getTranslations} from "next-intl/server";
import {Avatar} from "@/components/ui/avatar";
import {ButtonLink, TextButton} from "@/components/ui/button";
import {HomeScreenHelp} from "@/components/notifications/home-screen-help";
import {Card, Chevron, ListRow, Rows} from "@/components/ui/card";
import {KnitIn} from "@/components/ui/motion/knit-in";
import {AppLink} from "@/components/ui/navigation";
import {BackRow} from "@/components/ui/page-header";
import {Screen} from "@/components/ui/screen";
import {requireViewer} from "@/server/auth";
import {mySizes, youSummary} from "@/server/auth/account";
import {currentDeviceKind} from "@/server/auth/request";
import {account, ownSessionIds} from "@/server/auth/security";
import {faceIdPinWindow} from "@/server/auth/webauthn";
import {ownRevealOpenings} from "@/server/draw";
import {withFamily} from "@/server/db/client";
import {getGettingList} from "@/server/lists/claims";
import {getUnreadCount, listNotifications} from "@/server/messages/inbox";
import {sizeLine} from "../lists/size-line";
import {signOut, switchProfile} from "./actions";
import {noticeText} from "./notice-text";
import {ActForm, FaceIdRow, LanguageRow, NotMeButton, RowDisc} from "./rows";
import {screenTitle} from "../sign-in/title";
import {activityDateFormat} from "../sign-in/styles";
import styles from "./rows.module.css";

function RowLink({href, icon, title, sub, trail}: {
  href: string; icon: Parameters<typeof RowDisc>[0]["icon"]; title: string; sub?: string; trail?: ReactNode;
}) {
  return (
    <li>
      <AppLink href={href} transition="push" className="fge-press block rounded-[20px]">
        <ListRow as="span" className={styles.row} lead={<RowDisc icon={icon} />} title={title} sub={sub} trail={trail ?? <Chevron />} />
      </AppLink>
    </li>
  );
}

export async function generateMetadata() {
  return screenTitle("you.label");
}

export default async function AccountPage({searchParams}: {searchParams: Promise<{reported?: string}>}) {
  const viewer = await requireViewer();
  const t = await getTranslations("getIn.you");
  const auth = await getTranslations("auth");
  const ui = await getTranslations("ui");
  const lists = await getTranslations("lists");
  const draw = await getTranslations("draw");
  const questions = await getTranslations("questions");
  const format = await getFormatter();
  const locale = await getLocale() === "es" ? "es" : "en";
  const search = await searchParams;
  const now = new Date();
  const [{name, helpers, activity}, summary, getting, inbox, unread, allOpenings, mine, faceLetIn] = await Promise.all([
    withFamily(viewer.familyId, (tx) => account(tx, viewer)),
    withFamily(viewer.familyId, (tx) => youSummary(tx, viewer, now)),
    getGettingList(viewer),
    listNotifications(viewer),
    getUnreadCount(viewer),
    ownRevealOpenings(viewer),
    withFamily(viewer.familyId, (tx) => ownSessionIds(tx, viewer)),
    faceIdPinWindow(viewer),
  ]);
  const openings = allOpenings.filter(({sessionId}) => !mine.has(sessionId));
  const notices = await getTranslations("getIn.notices");
  const shortDevice = (kind: string | null) => notices(`device.${kind && ["iphone", "ipad", "android", "computer", "other"].includes(kind) ? kind : "unknown"}` as Parameters<typeof notices>[0])
    .replace(/^(an?|un|una) /, "");
  const actingFor = helpers.find(({id}) => id === viewer.actingAs);
  const profile = viewer.actingAs === viewer.personId ? summary
    : await withFamily(viewer.familyId, (tx) => mySizes(tx, viewer.familyId, viewer.actingAs));
  const device = auth(`device.${await currentDeviceKind()}` as Parameters<typeof auth>[0]);
  // the newest unread message leads; otherwise the newest of anything
  const message = inbox.find(({isRead}) => !isRead) ?? inbox[0];
  const event = activity[0];
  const latest = message && (!event || !message.isRead || message.createdAt >= event.at) ? message.title
    : event ? (await noticeText(event, viewer)).title : null;
  const wrapped = getting.filter(({wrapped: done}) => done).length;
  const sizes = await sizeLine(profile.noClothes, profile.sizes);

  return (
    <Screen back="/" name={t("label")} actions={(
      <ActForm action={signOut.bind(null, false)} className="flex flex-col items-center">
        <TextButton type="submit">{t("signOut")}</TextButton>
      </ActForm>
    )}>
      <BackRow href="/" parent={t("home")} backLabel={ui("back")} />
      <div className="flex items-center gap-4 px-edge pt-4 max-[299px]:flex-col max-[299px]:items-start max-[299px]:gap-3">
        <Avatar name={name} size={64} on="ground" />
        <div className="flex min-w-0 flex-col">
          <h1 className="text-title break-words">{name}</h1>
          {summary.familyName && <p className="text-body font-semibold">{summary.familyName}</p>}
        </div>
      </div>
      <KnitIn className={`${styles.settings} flex flex-col gap-3 px-edge pt-5 pb-2`}>
        {search.reported === "1" && <p role="status" className="text-body">{auth("feedback.reported")}</p>}
        {/* Face ID just let you in: the few minutes it allows a new PIN without one */}
        {faceLetIn && (
          <Card tone="next">
            <h2 className="text-card-title">{t("newPin")}</h2>
            <p className="pt-0.5 pb-3.5 text-body text-gold-ink">{t("newPinSub")}</p>
            <ButtonLink href="/account/pin" transition="push" variant="card" icon="lock">{t("newPinGo")}</ButtonLink>
          </Card>
        )}
        <Card flush className="px-[18px] py-0.5">
          <Rows as="ul">
            <RowLink href="/exchanges" icon="gift" title={draw("title")} />
            {actingFor && <RowLink href={`/lists/${viewer.actingAs}`} icon="list" title={lists("myList")} />}
            <RowLink href="/lists/getting" icon="gift" title={t("getting")}
              sub={wrapped ? t("gettingWrapped", {count: getting.length, wrapped}) : t("gettingSub", {count: getting.length})} />
            <RowLink href="/account/notices" icon="bell" title={t("notices")} sub={latest ?? t("noticesNone")}
              trail={unread > 0 ? (
                <span className="flex items-center gap-2.5">
                  <span aria-hidden="true" className="size-3 rounded-full bg-gold" />
                  <span className="sr-only">{notices("unread", {count: unread})}</span>
                  <Chevron />
                </span>
              ) : undefined} />
            <RowLink href="/account/questions" icon="message" title={questions("askedTitle")} sub={questions("askedSub")} />
            <RowLink href={`/lists/${viewer.actingAs}/profile`} icon="shirt" title={t("sizes")}
              sub={sizes ?? t("sizesNone")} />
          </Rows>
        </Card>
        <Card flush className="px-[18px] py-0.5">
          <Rows as="ul">
            <LanguageRow current={locale} />
            <FaceIdRow key={String(summary.faceId)} on={summary.faceId} device={device} className={styles.row} />
            <RowLink href="/account/phones" icon="phone" title={t("phones")} sub={t("phonesSub", {count: summary.devices})} />
            <RowLink href="/account/activity" icon="eye" title={t("activity")} sub={t("activitySub")} />
          </Rows>
        </Card>
        {(helpers.length > 0 || (viewer.isOrganizer && !actingFor)) && (
          <Card flush className="px-[18px] py-0.5">
            <Rows as="ul">
              {viewer.isOrganizer && !actingFor && <RowLink href="/family" icon="star" title={auth("manageFamily")}
                sub={t(summary.coOrganizer ? "manageCo" : "manage")} />}
              {helpers.filter(({id}) => id !== viewer.actingAs).map(({id, name: helped}) => (
                <li key={id}>
                  <ActForm action={switchProfile.bind(null, id)}>
                    <button type="submit" className="fge-press block w-full cursor-pointer rounded-[20px] text-left">
                      <ListRow as="span" className={styles.row} lead={<Avatar name={helped} size={44} />} title={auth("helpAs", {name: helped})}
                        trail={<Chevron />} />
                    </button>
                  </ActForm>
                </li>
              ))}
            </Rows>
          </Card>
        )}
        <Card as="section" className="space-y-3">
          <h2 className="text-card-title">{auth("revealActivity")}</h2>
          {!openings.length && <p className="text-body">{auth("noRevealActivity")}</p>}
          <ul className="flex flex-col gap-4">
            {openings.map(({exchangeId, exchangeName, version, sessionId, openedAt, deviceKind, disputed}) => (
              <li key={`${exchangeId}.${version}.${sessionId}`} className="space-y-2 text-body">
                <p>{auth("revealOpened", {exchange: exchangeName, device: auth(`device.${deviceKind ?? "other"}` as Parameters<typeof auth>[0])})}</p>
                <time dateTime={openedAt.toISOString()}>{format.dateTime(openedAt, activityDateFormat)}</time>
                {disputed ? <p>{auth("alreadyReported")}</p> : (
                  <NotMeButton report={{sessionId}} device={shortDevice(deviceKind)} opened
                    variant="outline" className="border-ink/60! text-ink!" />
                )}
              </li>
            ))}
          </ul>
        </Card>
        <HomeScreenHelp key={viewer.actingAs} actingAs={viewer.actingAs} className="ml-0 text-ink" familyId={viewer.familyId} card />
      </KnitIn>
    </Screen>
  );
}
