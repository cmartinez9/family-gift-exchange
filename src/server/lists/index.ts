import "server-only";
import {and, asc, count, eq, inArray, isNull, or} from "drizzle-orm";
import {withFamily} from "../db/client";
import type {FamilyTransaction} from "../db/database";
import {aboutMe, items, people, sizes} from "../db/schema";
import {hidesClaims, requireListActor, requireListPerson, type ListViewer} from "./access";
import {listClaimMarks, type ClaimMark} from "./claims";
import {listItemsScope} from "./item-records";
import {projectItem} from "./items";
import {isListReady, isSizeKind} from "./validation";

export {ListError} from "./access";
export {getClosedSeason, getListExchangeCard, setExchangeBudget} from "./budget";
export {addListItem, copyListItem, editListItem, fillLinkPreview, getListPhoto, moveListItem, refreshListItem, removeListItem, undoListCopy} from "./items";
export type {ListEvents} from "./list-events";
export {saveAboutField, saveListSize, saveNoClothes} from "./profile";

export async function listFamilyWishlists(viewer: ListViewer) {
  return withFamily(viewer.familyId, async (tx) => {
    await requireListActor(tx, viewer);
    const members = await tx.select({
      id: people.id, name: people.displayName, noClothes: people.noClothes, helperId: people.helperId,
    }).from(people).where(and(eq(people.familyId, viewer.familyId), isNull(people.removedAt)))
      .orderBy(asc(people.displayName), asc(people.id));
    const totals = await tx.select({id: items.ownerId, count: count()}).from(items)
      .where(and(eq(items.familyId, viewer.familyId), isNull(items.archivedAt))).groupBy(items.ownerId);
    const sizesGiven = await tx.select({id: sizes.personId, kind: sizes.kind}).from(sizes)
      .where(eq(sizes.familyId, viewer.familyId));
    const itemCounts = new Map(totals.map((total) => [total.id, total.count]));
    const answered = new Map<string, Set<string>>();
    for (const row of sizesGiven) {
      const set = answered.get(row.id) ?? new Set<string>();
      set.add(row.kind);
      answered.set(row.id, set);
    }
    return members.map((member) => {
      const itemCount = itemCounts.get(member.id) ?? 0;
      return {
        id: member.id, name: member.name, helperId: member.helperId, itemCount,
        ready: isListReady(itemCount, member.noClothes, answered.get(member.id) ?? new Set()),
      };
    });
  });
}

type ItemView = ReturnType<typeof projectItem> & {claim?: ClaimMark; onMyList?: true; myCopyId?: string};

/**
 * Which of someone else's things the person you act for already has: a copy of it, or a thing with the
 * same store link. Read only from that person's own list, so nothing on the other list changes.
 */
async function alreadyOnList(tx: FamilyTransaction, familyId: string, actingAs: string, entries: {id: string; url: string | null}[]) {
  const urls = [...new Set(entries.flatMap(({url}) => {
    if (!url) return [];
    try {
      return new URL(url).pathname !== "/" ? [url] : [];
    } catch {
      return [];
    }
  }))];
  if (!entries.length) return {copies: new Map<string, string>(), urls: new Set<string>()};
  const rows = await tx.select({id: items.id, copiedFrom: items.copiedFromItemId, url: items.url}).from(items).where(and(
    listItemsScope(familyId, actingAs),
    or(inArray(items.copiedFromItemId, entries.map(({id}) => id)), ...(urls.length ? [inArray(items.url, urls)] : [])),
  ));
  return {
    copies: new Map(rows.flatMap(({id, copiedFrom}) => copiedFrom ? [[copiedFrom, id]] : [])),
    urls: new Set(rows.flatMap(({url}) => url && urls.includes(url) ? [url] : [])),
  };
}

export async function getWishlist(viewer: ListViewer, ownerId: string) {
  return withFamily(viewer.familyId, async (tx) => {
    const current = await requireListActor(tx, viewer);
    const owner = await requireListPerson(tx, viewer.familyId, ownerId);
    const sizesGiven = (await tx.select({
      kind: sizes.kind, value: sizes.value, updatedAt: sizes.updatedAt,
    }).from(sizes).where(and(eq(sizes.familyId, viewer.familyId), eq(sizes.personId, ownerId))))
      .filter((size) => isSizeKind(size.kind));
    const [profile] = await tx.select({
      likes: aboutMe.likes, dislikes: aboutMe.dislikes, allergies: aboutMe.allergies, colors: aboutMe.colors,
    }).from(aboutMe).where(and(eq(aboutMe.familyId, viewer.familyId), eq(aboutMe.personId, ownerId)));
    const entries = await tx.select().from(items).where(listItemsScope(viewer.familyId, ownerId))
      .orderBy(asc(items.position), asc(items.id));
    const showClaims = !hidesClaims(current, owner.id);
    const marks = showClaims ? await listClaimMarks(tx, current, owner.id) : undefined;
    const canEdit = owner.id === viewer.actingAs;
    const mine = canEdit ? undefined : await alreadyOnList(tx, viewer.familyId, current.actingAs, entries);
    // While helping, things are added to the helped person's list, and the words name them.
    const [helped] = !canEdit && current.actingAs !== current.personId
      ? await tx.select({id: people.id, displayName: people.displayName}).from(people)
        .where(and(eq(people.familyId, viewer.familyId), eq(people.id, current.actingAs)))
      : [];
    return {
      owner: {id: owner.id, name: owner.displayName, noClothes: owner.noClothes},
      canEdit,
      addsTo: helped ? {id: helped.id, name: helped.displayName} : canEdit ? undefined : {id: current.actingAs, name: null},
      canClaim: showClaims,
      ready: isListReady(entries.length, owner.noClothes, new Set(sizesGiven.map(({kind}) => kind))),
      sizes: sizesGiven,
      about: profile ?? {likes: null, dislikes: null, allergies: null, colors: null},
      items: entries.map((item): ItemView => {
        const claim = marks?.get(item.id);
        const projection = projectItem(item);
        const myCopyId = mine?.copies.get(item.id);
        const onMyList = myCopyId || (item.url !== null && mine?.urls.has(item.url));
        return {...projection, ...(claim && {claim}), ...(onMyList && {onMyList: true as const}), ...(myCopyId && {myCopyId})};
      }),
    };
  });
}
