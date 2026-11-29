import {getTranslations} from "next-intl/server";
import {notFound} from "next/navigation";
import {TextLink} from "@/components/ui/button";
import {Card} from "@/components/ui/card";
import {BackRow, PageTitle} from "@/components/ui/page-header";
import {Screen} from "@/components/ui/screen";
import {requireViewer} from "@/server/auth";
import {loadWishlist} from "../../../data";
import {ItemForm} from "../../../item-form";

const TITLES = {link: "newLink", note: "newNote"} as const;
const LEADS = {link: "addLinkSub", note: "addNoteSub"} as const;

/**
 * Adding starts with a link: "Add something" opens the paste field. Writing it in yourself (`note`), with an
 * optional photo, is the quieter way offered under that field.
 */
export default async function NewItemPage({params, searchParams}: {
  params: Promise<{personId: string}>;
  searchParams: Promise<{kind?: string}>;
}) {
  const viewer = await requireViewer();
  const {personId} = await params;
  const {kind} = await searchParams;
  if (kind !== "link" && kind !== "note") notFound();
  const [list, t, ui] = await Promise.all([loadWishlist(viewer, personId, true), getTranslations("lists"), getTranslations("ui")]);
  const back = `/lists/${list.owner.id}`;
  const parent = list.owner.id === viewer.personId ? t("myList") : t("namedList", {name: list.owner.name});
  return (
    <Screen back={back}>
      <BackRow href={back} parent={parent} backLabel={ui("back")} />
      <PageTitle title={t(TITLES[kind])} lead={t(LEADS[kind])} />
      <div className="px-edge pt-5 pb-8">
        <Card>
          <ItemForm ownerId={list.owner.id} kind={kind} alternative={kind === "link" && (
            <TextLink transition="push" href={`/lists/${list.owner.id}/items/new?kind=note`} className="-mt-2 -ml-3 self-start text-left">
              {t("enterYourself")}
            </TextLink>
          )} />
        </Card>
      </div>
    </Screen>
  );
}
