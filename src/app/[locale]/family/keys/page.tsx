import {getLocale, getTranslations} from "next-intl/server";
import {notFound} from "next/navigation";
import {ButtonLink} from "@/components/ui/button";
import {Card} from "@/components/ui/card";
import {BackRow, PageTitle} from "@/components/ui/page-header";
import {Screen} from "@/components/ui/screen";
import {requireViewer} from "@/server/auth";
import {readiness} from "@/server/auth/families";
import {appOrigin} from "@/server/auth/request";
import {withFamily} from "@/server/db/client";
import {SetupSteps} from "../../exchanges/setup";
import {KeysList} from "./key-row";

export const metadata = {referrer: "no-referrer", robots: {index: false, follow: false}};

export default async function KeysPage() {
  const viewer = await requireViewer();
  const board = await withFamily(viewer.familyId, (tx) => readiness(tx, viewer, new Date()));
  if (!board?.canSendKeys) notFound();
  const [t, draw, ui, locale] = await Promise.all([getTranslations("auth"), getTranslations("draw"), getTranslations("ui"), getLocale()]);
  const familyLink = new URL(`/${locale}/sign-in?family=${viewer.familyId}`, appOrigin()).href;
  const names = new Map(board.members.map(({id, name}) => [id, name]));
  const own = board.members.filter(({helperId}) => !helperId);
  // the last setup step: names are drawn and someone still has a key to open
  const setup = !board.constraintsOpen && own.some(({joinedAt}) => !joinedAt);
  // back from the last step is the step before it, names drawn; otherwise the family page Send keys sits on
  const parent = setup && board.exchangeId
    ? {href: `/exchanges/${board.exchangeId}/manage/draw`, name: draw("setup.sealedTitle")}
    : {href: "/family", name: draw("season.peopleAndHouses")};
  const unsent = own.filter(({id, joinedAt}) => !joinedAt && !board.sent.some(({personId}) => personId === id)).length;
  return (
    <Screen back={parent.href} name={t("sendKeys")} className="print:min-h-0 print:bg-white print:text-black print:[&>[data-actions]]:hidden"
      actions={<>
        {/* a way on whether every key is sent or not: what is left waits on Home's gold card */}
        <ButtonLink href="/family/group-chat" transition="push" variant="outline" icon="share">{draw("keys.tellFamily")}</ButtonLink>
        <ButtonLink href="/" icon="arrow" data-keys-onward="">{unsent ? draw("keys.finishLater") : draw("keys.done")}</ButtonLink>
      </>}>
      <div className="print:hidden">
        <BackRow href={parent.href} parent={parent.name} backLabel={ui("back")} />
        {setup && <SetupSteps step={5} />}
        <PageTitle title={t("sendKeys")} lead={draw("keys.lead")} />
        {unsent > 0 && <p className="px-edge pt-2 text-body">{draw("keys.laterHint")}</p>}
      </div>
      <div id="requests" />
      <KeysList people={own.map(({id, name, joinedAt}) => ({
        id, name, joined: Boolean(joinedAt), sent: board.sent.some(({personId}) => personId === id),
        requestedAt: board.requests.find(({personId}) => personId === id)?.at.toISOString(),
      }))} helped={board.members.filter(({helperId}) => helperId).map(({id, name, helperId}) => ({id, name, helper: names.get(helperId!) ?? ""}))} />
      <div className="px-edge pt-3 pb-6 print:hidden">
        <Card className="flex flex-col gap-1.5">
          <label htmlFor="family-address" className="text-body font-bold text-muted-ink">{t("familyReturnAddress")}</label>
          <input id="family-address" readOnly value={familyLink}
            className="h-14 w-full rounded-pill bg-card-track px-5 text-body font-semibold text-ink focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-ink" />
          <p className="text-body text-muted-ink">{draw("keys.addressHint")}</p>
        </Card>
      </div>
    </Screen>
  );
}
