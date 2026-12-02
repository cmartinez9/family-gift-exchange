import {getLocale, getTranslations} from "next-intl/server";
import {Avatar} from "@/components/ui/avatar";
import {BackRow, PageTitle} from "@/components/ui/page-header";
import {KnitIn} from "@/components/ui/motion/knit-in";
import {Screen} from "@/components/ui/screen";
import {requireViewer} from "@/server/auth";
import {getListExchangeCard} from "@/server/lists";
import {isListId} from "@/server/lists/access";
import {getListRecipient} from "@/server/lists/my-person";
import {FlashToast} from "../controls";
import {loadWishlist} from "../data";
import {toItemView} from "../item-view";
import {sizeLine} from "../size-line";
import {tabHrefs} from "../tabs";
import {ClaimItem} from "./claim-item";
import {OwnList} from "./own-list";
import {ProfileSummary} from "./profile-summary";

export default async function PersonListPage({params, searchParams}: {
  params: Promise<{personId: string}>;
  searchParams: Promise<{done?: string; copy?: string}>;
}) {
  const viewer = await requireViewer();
  const [{personId}, {done, copy}] = await Promise.all([params, searchParams]);
  const [list, exchange, t, ui, locale] = await Promise.all([
    loadWishlist(viewer, personId), getListExchangeCard(viewer), getTranslations("lists"), getTranslations("ui"), getLocale(),
  ]);
  const items = list.items.map((item) => toItemView(item, locale));

  if (list.canEdit) {
    const own = list.owner.id === viewer.personId;
    return (
      <Screen tab="list" tabHrefs={tabHrefs(viewer)} name={own ? t("myList") : t("namedList", {name: list.owner.name})}>
        <FlashToast message={done === "added" ? t("added") : done === "saved" ? t("saved") : null} />
        <PageTitle title={own ? t("myList") : t("namedList", {name: list.owner.name})} count={t("itemCount", {count: items.length})}
          lead={own ? t("myListLead") : t("helping", {name: list.owner.name})} />
        <OwnList ownerId={list.owner.id} items={items} sizes={await sizeLine(list.owner.noClothes, Object.fromEntries(list.sizes.map(({kind, value}) => [kind, value])))} closeLabel={ui("close")} />
      </Screen>
    );
  }

  const recipientId = await getListRecipient(viewer, exchange?.id);
  const budget = recipientId === list.owner.id ? exchange?.budgetAmount ?? null : null;
  const addsTo = list.addsTo ?? {id: viewer.actingAs, name: null};
  // Back from "Add to my list too": the toast says where it went, and Undo takes the new copy off again.
  const copied = done === "copied" && copy && isListId(copy);
  return (
    <Screen back="/lists" name={t("namedList", {name: list.owner.name})}>
      <FlashToast message={copied ? addsTo.name ? t("copy.addedFor", {name: addsTo.name}) : t("added") : null}
        undo={copied ? {ownerId: addsTo.id, itemId: copy} : undefined} />
      <BackRow href="/lists" parent={t("familyLists")} backLabel={ui("back")} />
      <div className="flex items-center gap-4 px-edge pt-4 text-snow-white max-[299px]:flex-col max-[299px]:items-start max-[299px]:gap-3">
        <Avatar name={list.owner.name} on="ground" size={56} />
        <h1 className="min-w-0 break-words text-title">{t("namedList", {name: list.owner.name})}</h1>
      </div>
      <p className="px-edge pt-3 text-lead text-snow-white">{t("otherLead", {name: list.owner.name})}</p>
      <div className="flex flex-col gap-card-gap px-edge pt-5 pb-8">
        {items.length === 0
          ? <p className="text-body text-snow-white">{t("noItemsOther")}</p>
          : (
            <KnitIn as="ul" className="flex flex-col gap-card-gap">
              {items.map((item) => (
                <li key={item.id}><ClaimItem actingAs={viewer.actingAs} ownerId={list.owner.id} item={item} budget={budget}
                  canClaim={list.canClaim} addsTo={addsTo} /></li>
              ))}
            </KnitIn>
          )}
        <ProfileSummary list={list} />
      </div>
    </Screen>
  );
}
