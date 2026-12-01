import {getTranslations} from "next-intl/server";
import {ButtonLink} from "@/components/ui/button";
import {Card, stackRow, stackWords} from "@/components/ui/card";
import {cn} from "@/components/ui/cn";
import {Tick} from "@/components/ui/inputs";
import {KnitIn} from "@/components/ui/motion/knit-in";
import {Screen} from "@/components/ui/screen";
import {requireWelcomeViewer, type WelcomeProps} from "../viewer";
import {faceIdOnDevice, listCount, mySizes, organizerName} from "@/server/auth/account";
import {activePerson} from "@/server/auth/access";
import {phoneOwnerName} from "@/server/auth/borrowed";
import {withFamily} from "@/server/db/client";
import {listFamilyWishlists} from "@/server/lists";
import {Greeting, WelcomeSteps} from "../../sign-in/get-in";
import {BorrowedAllSet} from "../borrowed/hand-back";
import {screenTitle} from "../../sign-in/title";
import {welcomeAssignment} from "../assignment";

function Row({done, title, sub}: {done: boolean; title: string; sub?: string}) {
  return (
    <li className={cn("flex min-h-14 items-center gap-3.5 py-2", stackRow)}>
      <Tick done={done} />
      <span className={cn("flex min-w-0 flex-col", stackWords)}>
        <span className="text-row-title">{title}</span>
        {sub && <span className="text-body text-muted-ink">{sub}</span>}
      </span>
    </li>
  );
}

export async function generateMetadata() {
  return screenTitle("done.home");
}

type DoneProps = {searchParams?: Promise<{borrowed?: string; home?: string}>};

/**
 * All set (2.10): the step bar knits up, ALL SET! knits in, and what you did is ticked; what waits says where.
 * `home` is what the home-screen step chose: added, or later.
 */
export default async function WelcomeDonePage(props: DoneProps = {}) {
  const viewer = await requireWelcomeViewer(props as WelcomeProps);
  const home = (await props.searchParams)?.home;
  if (viewer.borrowed) {
    // on someone else's phone (9.5): the owner signs the relative out of it
    const names = await withFamily(viewer.familyId, async (tx) => ({
      name: (await activePerson(tx, viewer.familyId, viewer.personId))?.displayName ?? "",
      owner: await phoneOwnerName(tx, viewer) ?? "",
      organizer: await organizerName(tx, viewer.familyId) ?? "",
    }));
    return <BorrowedAllSet {...names} />;
  }
  const [t, lists, later, {assignment, status}] = await Promise.all([
    getTranslations("getIn.done"), getTranslations("lists"), getTranslations("getIn.later"), welcomeAssignment(viewer),
  ]);
  const recipient = assignment?.recipientId
    ? (await listFamilyWishlists(viewer)).find(({id}) => id === assignment.recipientId)
    : undefined;
  const {sizes, things, face} = await withFamily(viewer.familyId, async (tx) => {
    const mine = await mySizes(tx, viewer.familyId, viewer.actingAs);
    return {
      sizes: mine.noClothes || Object.keys(mine.sizes).length > 0,
      things: await listCount(tx, viewer.familyId, viewer.actingAs),
      face: await faceIdOnDevice(tx, viewer),
    };
  });
  return (
    <Screen actions={<ButtonLink href="/" icon="arrow" transition="fade">{t("home")}</ButtonLink>}>
      <WelcomeSteps step={5} done allDone={sizes && things > 0 && home === "added"} waitingStep={status === "waiting" || (assignment && !assignment.recipientId) ? 2 : undefined} />
      <Greeting heading top={t("top")} bottom={t("bottom")} />
      <div className="px-edge pt-7">
        <Card flush className="px-5 py-2">
          <KnitIn as="ul" className="fge-rows flex flex-col">
            <Row done title={t("backIn")} sub={face ? t("backInFace") : t("backInPin")} />
            {recipient ? <Row done title={lists("givingTo", {name: recipient.name})} /> : status === "waiting" && <Row done={false} title={later("title")} />}
            <Row done={sizes} title={sizes ? t("sizes") : t("sizesLater")} />
            <Row done={things > 0} title={things > 0 ? t("list", {count: things}) : t("listLater")} sub={things > 0 ? t("listSub") : undefined} />
            {home && <Row done={home === "added"} title={home === "added" ? t("homeScreen") : t("homeScreenLater")} />}
          </KnitIn>
        </Card>
      </div>
    </Screen>
  );
}
