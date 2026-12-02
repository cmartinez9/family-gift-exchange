import {getLocale, getTranslations} from "next-intl/server";
import {notFound, redirect} from "next/navigation";
import {Card} from "@/components/ui/card";
import {BackRow, PageTitle} from "@/components/ui/page-header";
import {Screen} from "@/components/ui/screen";
import {requireViewer} from "@/server/auth";
import {loadWishlist} from "../../../../data";
import {photoPath} from "../../../../item-view";
import {CopyForm} from "./copy-form";

/**
 * "Add to my list too", checked first: a thing on someone else's list, filled in on a page like Paste a link,
 * to change anything before it lands at the end of the list you act for. Back on their list, its card says
 * it is on your list too. A borrowed sign-in never gets here (requireViewer).
 */
export default async function CopyItemPage({params}: {params: Promise<{personId: string; itemId: string}>}) {
  const viewer = await requireViewer();
  const {personId, itemId} = await params;
  const [list, t, ui, locale] = await Promise.all([
    loadWishlist(viewer, personId), getTranslations("lists"), getTranslations("ui"), getLocale(),
  ]);
  if (list.canEdit || !list.addsTo) notFound();
  const item = list.items.find(({id}) => id === itemId.toLowerCase());
  if (!item) notFound();
  const back = `/lists/${list.owner.id}`;
  if (item.onMyList) redirect(`/${locale}${back}`);
  const name = list.addsTo.name;
  const title = name ? t("copy.titleFor", {name}) : t("copy.title");
  return (
    <Screen back={back}>
      <BackRow href={back} parent={t("namedList", {name: list.owner.name})} backLabel={ui("back")} />
      <PageTitle title={title} lead={t("copy.lead", {name: list.owner.name})} />
      <div className="px-edge pt-5 pb-8">
        <Card>
          <CopyForm actingAs={viewer.actingAs} itemId={item.id} submitLabel={title} initial={{
            kind: item.kind, title: item.unnamed ? "" : item.title, note: item.note, price: item.price,
            url: item.url, store: item.store, unnamed: item.unnamed,
            photo: item.hasPhoto ? photoPath(locale, item.id, item.updatedAt) : undefined,
          }} />
        </Card>
      </div>
    </Screen>
  );
}
