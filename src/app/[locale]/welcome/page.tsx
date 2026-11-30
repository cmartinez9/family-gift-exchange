import {getLocale, getTranslations} from "next-intl/server";
import {redirect} from "next/navigation";
import {ButtonLink, TextLink} from "@/components/ui/button";
import {requireViewer} from "@/server/auth";
import {organizerName} from "@/server/auth/account";
import {withFamily} from "@/server/db/client";
import {listFamilyWishlists} from "@/server/lists";
import {MemberPerson} from "../exchanges/person";
import {WelcomeSteps} from "../sign-in/get-in";
import {welcomeAssignment} from "./assignment";
import {PersonLater, WelcomePerson} from "./person-step";

/**
 * Keep the reveal inside onboarding instead of opening the person's page.
 * See README.md#join-and-return for person-step availability and continuation.
 */
export default async function WelcomePage() {
  const viewer = await requireViewer();
  const {assignment, status} = await welcomeAssignment(viewer);
  if (!assignment && status !== "waiting") redirect(`/${await getLocale()}/welcome/sizes`);
  const [t, getIn] = await Promise.all([getTranslations("draw"), getTranslations("getIn")]);
  const next = <ButtonLink href="/welcome/sizes" icon="arrow" prefetch={false} transition="step">{getIn("person.next")}</ButtonLink>;

  if (!assignment) {
    const organizer = await withFamily(viewer.familyId, (tx) => organizerName(tx, viewer.familyId));
    return <PersonLater title={getIn("later.title")}
      lead={organizer ? getIn("later.leadOrganizer", {organizer}) : getIn("later.lead")}
      when={getIn("later.when")} lockScreen={getIn("later.lockScreen")} next={next} />;
  }

  const recipient = assignment.recipientId
    ? (await listFamilyWishlists(viewer)).find(({id}) => id === assignment.recipientId)?.name ?? null
    : null;
  const context = {id: assignment.exchangeId, subject: viewer.actingAs, version: assignment.version};
  return (
    <WelcomePerson key={`${context.subject}/${context.version}`} opened={recipient} lead={t("person.lead")} onlyYou={t("person.onlyYou")}
      next={next} reveal={
        <MemberPerson context={context} seen={false}
          canReport={false} canAsk={false} budget={assignment.budgetAmount === null ? null : Number(assignment.budgetAmount)}
          outgoing={[]} incoming={[]} back="/" backLabel={t("person.backHome")} answerHref={`/exchanges/${context.id}?answer=1`}
          steps={<WelcomeSteps step={2} />}
          onboarding={{next, skip: <TextLink href="/welcome/sizes" prefetch={false} transition="step" className="self-center">{getIn("sizes.skip")}</TextLink>}} />
      } />
  );
}
