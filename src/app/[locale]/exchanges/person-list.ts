import "server-only";
import {getTranslations} from "next-intl/server";
import type {Viewer} from "@/server/auth";
import {myPerson} from "@/server/draw";
import {getWishlist} from "@/server/lists";
import {aboutFields, sizeKinds, sizePresets, type AboutField} from "@/server/lists/validation";

export type PersonItem = {
  id: string; title: string; store: string | null; price: string | null; photo: string | null; note: string | null;
};
/** What your person's page shows after the reveal: their list, a sizes line and what they put in About me. */
export type PersonList = {items: PersonItem[]; sizes: string | null; about: Array<{field: AboutField; value: string}>};
/** Your person, already opened: who they are and their list. */
export type OpenedPerson = {id: string; name: string; list: PersonList};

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
    if (!value || kind === "shoeSystem" || kind === "other") return [];
    return [`${t(`size.${kind}`)} ${value}${kind === "shoes" && system ? ` (${t(`shoe.${system}`)})` : ""}`];
  });
  return {name: list.owner.name, list: {
    sizes: shown.length ? shown.join(" · ") : null,
    about: aboutFields.flatMap((field) => {
      const value = list.about[field];
      return value ? [{field, value}] : [];
    }),
    items: list.items.map((item) => ({
      id: item.id, title: item.title, store: item.store, price: item.price, note: item.note,
      photo: item.hasPhoto ? "photo" : item.hasIcon ? "icon" : null,
    })),
  }};
}

/**
 * The person this viewer already opened for this draw, for screens that open straight onto their page
 * (Home's and Family's pass). Null until they have opened it, or when the draw has moved on.
 */
export async function loadOpenedPerson(viewer: Viewer, exchangeId: string, version: number): Promise<OpenedPerson | null> {
  const assignment = await myPerson(viewer, exchangeId);
  if (!assignment?.recipientId || assignment.version !== version) return null;
  const person = await loadPersonList(viewer, assignment.recipientId);
  return person ? {id: assignment.recipientId, ...person} : null;
}
