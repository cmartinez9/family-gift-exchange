import {getTranslations} from "next-intl/server";
import type {Viewer} from "@/server/auth";
import {myPerson} from "@/server/draw";
import type {AddsTo} from "../lists/copy-line";
import {getWishlist} from "@/server/lists";
import {aboutFields, sizeKinds, sizePresets, type AboutField} from "@/server/lists/validation";
import {noteEmptyListViewed} from "@/server/messages";

export type PersonItem = {
  id: string; title: string; store: string | null; price: string | null; photo: string | null; note: string | null; onMyList?: true; myCopyId?: string;
};
/** What your person's page shows after the reveal: their list, a sizes line and what they put in About me. */
export type PersonList = {addsTo?: AddsTo; items: PersonItem[]; sizes: string | null; about: Array<{field: AboutField; value: string}>};
/** Your person, already opened: who they are, their list, and whether an empty list asked for a nudge. */
export type OpenedPerson = {id: string; name: string; list: PersonList; nudged: boolean};

/** Your person's list, sizes and About me for their page, read with the viewer's own access. A practice person has no list. */
export async function loadPersonList(viewer: Viewer, personId: string): Promise<{name: string; list: PersonList} | undefined> {
  let list;
  try {
    list = await getWishlist(viewer, personId);
  } catch {
    return undefined;
  }
  const t = await getTranslations("lists");
  const sizes = new Map(list.sizes.map((size) => [size.kind, size.value]));
  const system = sizePresets.shoeSystem.find((preset) => preset === sizes.get("shoeSystem"));
  const shown = list.owner.noClothes ? [t("noClothes")] : sizeKinds.flatMap((kind) => {
    const value = sizes.get(kind);
    if (!value || kind === "shoeSystem") return [];
    return [`${t(`size.${kind}`)} ${value}${kind === "shoes" && system ? ` (${t(`shoe.${system}`)})` : ""}`];
  });
  return {name: list.owner.name, list: {
    ...(list.addsTo && {addsTo: list.addsTo}),
    sizes: shown.length ? shown.join(" · ") : null,
    about: aboutFields.flatMap((field) => {
      const value = list.about[field];
      return value ? [{field, value}] : [];
    }),
    items: list.items.map((item) => ({
      // A thing named only by its store ("Amazon") does not repeat the store's name under it.
      id: item.id, title: item.title, store: item.unnamed ? null : item.store, price: item.price, note: item.note,
      photo: item.hasPhoto ? "photo" : item.hasIcon ? "icon" : null,
      ...(item.onMyList && {onMyList: true as const}),
      ...(item.myCopyId && {myCopyId: item.myCopyId}),
    })),
  }};
}

export async function loadOpenedPerson(viewer: Viewer, exchangeId: string, version: number): Promise<OpenedPerson | null> {
  const assignment = await myPerson(viewer, exchangeId);
  if (!assignment?.recipientId || assignment.version !== version) return null;
  const person = await loadPersonList(viewer, assignment.recipientId);
  if (!person) return null;
  const nudged = person.list.items.length === 0
    ? await noteEmptyListViewed(viewer, exchangeId, assignment.recipientId).catch(() => false)
    : false;
  return {id: assignment.recipientId, ...person, nudged};
}
