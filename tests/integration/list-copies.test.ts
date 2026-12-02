import {randomUUID} from "node:crypto";
import {and, eq} from "drizzle-orm";
import sharp from "sharp";
import {afterAll, beforeAll, describe, expect, it, vi} from "vitest";
import {signInDevice} from "../../src/server/auth/access";
import {actFor} from "../../src/server/auth/security";
import {digest, secret} from "../../src/server/auth/session";
import {withFamily} from "../../src/server/db/client";
import {claims, families, items, outbox, people} from "../../src/server/db/schema";
import {
  addListItem, copyListItem, editListItem, getWishlist, removeListItem, undoListCopy, type ListEvents,
} from "../../src/server/lists";
import {claimItem} from "../../src/server/lists/claims";
import type {ListPhotoStorage} from "../../src/server/lists/photo-storage";
import type {LinkPreview} from "../../src/server/lists/link-preview";

vi.mock("server-only", () => ({}));

// "Add to my list too": a one-time copy of someone else's thing on the list you act for. Fictional family.
const familyId = randomUUID();
const otherFamilyId = randomUUID();
const ids = {hazel: randomUUID(), clover: randomUUID(), bramble: randomUUID(), pip: randomUUID(), outsider: randomUUID()};

function viewer(personId: string, actingAs = personId, family = familyId) {
  return {familyId: family, personId, actingAs, sessionId: randomUUID(), isOrganizer: false};
}

const hazel = viewer(ids.hazel);
const clover = viewer(ids.clover);
const bramble = viewer(ids.bramble);
// Clover looks after Pip, and is acting for Pip here.
const cloverForPip = viewer(ids.clover, ids.pip);
const outsider = viewer(ids.outsider, ids.outsider, otherFamilyId);
const quiet: ListEvents = {claimedItemChanged: vi.fn(async () => undefined), budgetChanged: async () => undefined};

const files = new Map<string, Uint8Array<ArrayBuffer>>();
const storage: ListPhotoStorage = {
  async put(key, bytes) { files.set(key, Uint8Array.from(bytes)); },
  async get(key) { return files.get(key) ?? null; },
  async remove(key) { files.delete(key); },
};
const services = {storage, events: quiet};
let image: Buffer;

async function storeLink(title: string, url: string, extra: Partial<LinkPreview> = {}) {
  return addListItem(hazel, ids.hazel, {kind: "link", link: url, note: "Saw it at the flea market. Any red one is perfect."}, {
    ...services,
    resolve: async () => ({url, title, price: "32.00", store: "gift.example.com", icon: "store", image, ...extra}),
  });
}
const row = (itemId: string) => withFamily(familyId, async (tx) => {
  const [found] = await tx.select().from(items).where(and(eq(items.familyId, familyId), eq(items.id, itemId)));
  return found;
});
const onList = async (actor: typeof clover, ownerId: string, itemId: string) =>
  (await getWishlist(actor, ownerId)).items.find((item) => item.id === itemId)?.onMyList ?? false;

beforeAll(async () => {
  image = await sharp({create: {width: 4, height: 4, channels: 3, background: "#b8322f"}}).webp().toBuffer();
  await withFamily(familyId, async (tx) => {
    await tx.insert(families).values({id: familyId, name: "Copy fixture"});
    await tx.insert(people).values([
      {id: ids.hazel, familyId, displayName: "Hazel"},
      {id: ids.clover, familyId, displayName: "Clover"},
      {id: ids.bramble, familyId, displayName: "Bramble"},
    ]);
    await tx.insert(people).values({id: ids.pip, familyId, displayName: "Pip", helperId: ids.clover});
    for (const actor of [hazel, clover, bramble, cloverForPip]) {
      const session = await signInDevice(tx, familyId, actor.personId, {hash: digest(secret()), kind: "iphone", network: null}, new Date());
      actor.sessionId = session.id;
      if (actor.actingAs !== actor.personId) await actFor(tx, {...actor, actingAs: actor.personId}, actor.actingAs);
    }
  });
  await withFamily(otherFamilyId, async (tx) => {
    await tx.insert(families).values({id: otherFamilyId, name: "Other copy fixture"});
    await tx.insert(people).values({id: ids.outsider, familyId: otherFamilyId, displayName: "Snowmote"});
    const session = await signInDevice(tx, otherFamilyId, ids.outsider, {hash: digest(secret()), kind: "iphone", network: null}, new Date());
    outsider.sessionId = session.id;
  });
});

afterAll(async () => {
  for (const family of [familyId, otherFamilyId]) {
    await withFamily(family, (tx) => tx.delete(families).where(eq(families.id, family)).execute());
  }
});

describe("add to my list too", () => {
  it("lands a checked copy at the end of your list with their note, and tells and marks no one", async () => {
    await addListItem(clover, ids.clover, {kind: "note", title: "Garden gloves"});
    const source = await storeLink("Red enamel teapot", "https://gift.example.com/teapot");
    await claimItem(bramble, source.id);
    const hazelBefore = await getWishlist(hazel, ids.hazel);
    const brambleBefore = await getWishlist(bramble, ids.hazel);
    const outboxBefore = await withFamily(familyId, (tx) => tx.select().from(outbox).where(eq(outbox.familyId, familyId)));
    expect(await onList(clover, ids.hazel, source.id)).toBe(false);

    const copied = await copyListItem(clover, source.id, {
      title: "Red enamel teapot", price: "32.00", note: "Saw it at the flea market. Any red one is perfect. Mine in green!",
    }, services);
    expect(copied).toMatchObject({created: true, sourceOwnerId: ids.hazel});
    const mine = await getWishlist(clover, ids.clover);
    expect(mine.items.map((item) => item.title)).toEqual(["Garden gloves", "Red enamel teapot"]);
    expect(mine.items[1]).toMatchObject({
      id: copied.item.id, kind: "link", note: "Saw it at the flea market. Any red one is perfect. Mine in green!",
      price: "32.00", store: "gift.example.com", url: "https://gift.example.com/teapot", hasPhoto: true,
    });
    expect(mine.items[1]).not.toHaveProperty("claim");
    expect(mine.items[1]).not.toHaveProperty("copiedFromItemId");
    // The copy carries no mark: Bramble sees it open on Clover's list.
    expect((await getWishlist(bramble, ids.clover)).items.find((item) => item.id === copied.item.id)).not.toHaveProperty("claim");
    expect(await withFamily(familyId, (tx) => tx.select().from(claims).where(and(eq(claims.familyId, familyId), eq(claims.itemId, copied.item.id))))).toEqual([]);
    // Hazel's list, and everyone else's view of it, is exactly as before; nobody was told.
    expect(await getWishlist(hazel, ids.hazel)).toEqual(hazelBefore);
    expect(await getWishlist(bramble, ids.hazel)).toEqual(brambleBefore);
    expect(await withFamily(familyId, (tx) => tx.select().from(outbox).where(eq(outbox.familyId, familyId)))).toEqual(outboxBefore);
    expect(quiet.claimedItemChanged).not.toHaveBeenCalled();
    // Clover's view of Hazel's list now says it is on Clover's list too.
    expect(await onList(clover, ids.hazel, source.id)).toBe(true);
    const stored = await row(copied.item.id);
    expect(stored.copiedFromItemId).toBe(source.id);
  });

  it("keeps a one-time copy with its own picture file when theirs changes or goes", async () => {
    const source = await storeLink("Pour-over coffee set", "https://gift.example.com/pour-over");
    const original = await row(source.id);
    const copied = await copyListItem(clover, source.id, {}, services);
    const copy = await row(copied.item.id);
    expect(copy.imageKey).toMatch(new RegExp(`^wishlist/${familyId}/`));
    expect(copy.imageKey).not.toBe(original.imageKey);
    expect(files.get(copy.imageKey!)).toEqual(files.get(original.imageKey!));
    // With nothing changed in the form, their note and price come across as they were.
    expect(copy).toMatchObject({title: "Pour-over coffee set", note: original.note, price: "32.00"});

    await editListItem(hazel, ids.hazel, source.id, {title: "Pour-over set, white", price: "45", note: "White only"}, services);
    expect(await row(copied.item.id)).toEqual(copy);
    await removeListItem(hazel, ids.hazel, source.id, services);
    expect(files.has(original.imageKey!)).toBe(false);
    expect(files.has(copy.imageKey!)).toBe(true);
    expect((await getWishlist(clover, ids.clover)).items.find((item) => item.id === copied.item.id)).toMatchObject({hasPhoto: true});
  });

  it("brings the action back once the copy is taken off, and counts the same store link as already there", async () => {
    const source = await storeLink("Wool slippers", "https://gift.example.com/slippers");
    const copied = await copyListItem(clover, source.id, {}, services);
    expect(await copyListItem(clover, source.id, {title: "A second one"}, services)).toMatchObject({created: false, item: {id: copied.item.id}});
    await removeListItem(clover, ids.clover, copied.item.id, services);
    expect(await onList(clover, ids.hazel, source.id)).toBe(false);

    await addListItem(clover, ids.clover, {kind: "link", link: "https://gift.example.com/slippers"}, {
      ...services, resolve: async () => ({url: "https://gift.example.com/slippers", title: "Slippers", price: null, store: "gift.example.com", icon: "store"}),
    });
    expect(await onList(clover, ids.hazel, source.id)).toBe(true);
    // Bramble has neither, so nothing is marked for Bramble.
    expect(await onList(bramble, ids.hazel, source.id)).toBe(false);
  });

  it("keeps an unnamed store link unnamed unless a name is given, and never copies a reservation", async () => {
    const source = await storeLink("", "https://gift.example.com/unnamed", {title: null, store: "Amazon", image: undefined});
    expect(source.unnamed).toBe(true);
    await claimItem(clover, source.id);
    const kept = await copyListItem(clover, source.id, {title: ""}, services);
    expect(kept.item).toMatchObject({title: "Amazon", unnamed: true, hasPhoto: false});
    expect((await getWishlist(bramble, ids.clover)).items.find((item) => item.id === kept.item.id)).not.toHaveProperty("claim");
    await removeListItem(clover, ids.clover, kept.item.id, services);
    const named = await copyListItem(clover, source.id, {title: "Wool slippers, size 8"}, services);
    expect(named.item).toMatchObject({title: "Wool slippers, size 8", unnamed: false});
    // Clover's own mark on Hazel's thing stays where it was.
    expect((await getWishlist(clover, ids.hazel)).items.find((item) => item.id === source.id)).toMatchObject({claim: "mine", onMyList: true});
  });

  it("adds to the helped person's list while helping, including from the helper's own list", async () => {
    const source = await storeLink("Knit scarf", "https://gift.example.com/scarf");
    const cloverOwn = await addListItem(clover, ids.clover, {kind: "note", title: "Puzzle box", note: "Any size"});
    expect((await getWishlist(cloverForPip, ids.hazel)).addsTo).toEqual({id: ids.pip, name: "Pip"});
    expect((await getWishlist(clover, ids.hazel)).addsTo).toEqual({id: ids.clover, name: null});
    const cloverBefore = (await getWishlist(clover, ids.clover)).items;

    const forPip = await copyListItem(cloverForPip, source.id, {}, services);
    const fromOwn = await copyListItem(cloverForPip, cloverOwn.id, {}, services);
    expect((await getWishlist(cloverForPip, ids.pip)).items.map((item) => item.id)).toEqual([forPip.item.id, fromOwn.item.id]);
    expect(fromOwn.item).toMatchObject({kind: "note", title: "Puzzle box", note: "Any size"});
    expect((await getWishlist(clover, ids.clover)).items).toEqual(cloverBefore);
    expect(await onList(cloverForPip, ids.hazel, source.id)).toBe(true);
    // Pip's list is the one Clover acts for: nothing on it can be added to it again.
    await expect(copyListItem(cloverForPip, forPip.item.id, {}, services)).rejects.toMatchObject({code: "forbidden"});
  });

  it("only undoes a copy on the acting person's list from the specified source", async () => {
    const source = await storeLink("Undo scarf", "https://gift.example.com/undo-scarf");
    const unrelated = await addListItem(clover, ids.clover, {kind: "note", title: "Keep this"});
    const copied = await copyListItem(clover, source.id, {}, services);
    const before = await getWishlist(clover, ids.clover);
    await expect(undoListCopy(clover, ids.clover, unrelated.id, source.id, services)).rejects.toMatchObject({code: "not-found"});
    await expect(undoListCopy(clover, ids.clover, copied.item.id, randomUUID(), services)).rejects.toMatchObject({code: "not-found"});
    await expect(undoListCopy(bramble, ids.clover, copied.item.id, source.id, services)).rejects.toMatchObject({code: "forbidden"});
    await expect(undoListCopy(clover, ids.clover, unrelated.id, undefined as unknown as string, services)).rejects.toMatchObject({code: "not-found"});
    expect(await getWishlist(clover, ids.clover)).toEqual(before);
    expect((await getWishlist(clover, ids.hazel)).items.find(({id}) => id === source.id)?.myCopyId).toBe(copied.item.id);
    await undoListCopy(clover, ids.clover, copied.item.id, source.id, services);
    expect((await getWishlist(clover, ids.clover)).items.some(({id}) => id === copied.item.id)).toBe(false);
    expect(await onList(clover, ids.hazel, source.id)).toBe(false);
  });

  it.each(["read", "write", "missing", "empty"])("adds nothing when the picture copy fails (%s), allowing a retry", async (failure) => {
    const source = await addListItem(hazel, ids.hazel, {kind: "photo", title: `Photo ${failure}`, upload: image}, services);
    const before = await getWishlist(clover, ids.clover);
    const broken: ListPhotoStorage = {
      ...storage,
      async get(key) {
        if (failure === "read") throw new Error("offline");
        if (failure === "missing") return null;
        if (failure === "empty") return new Uint8Array();
        return storage.get(key);
      },
      async put(key, bytes) {
        if (failure === "write") throw new Error("offline");
        return storage.put(key, bytes);
      },
    };
    await expect(copyListItem(clover, source.id, {}, {...services, storage: broken})).rejects.toMatchObject({code: "storage-unavailable"});
    expect(await getWishlist(clover, ids.clover)).toEqual(before);
    expect(await onList(clover, ids.hazel, source.id)).toBe(false);
    expect(await copyListItem(clover, source.id, {}, services)).toMatchObject({created: true, item: {hasPhoto: true}});
  });

  it.each(["https://homepage.example.com", "https://homepage.example.com/", "https://homepage.example.com/?sale=1"])("does not match a bare homepage (%s), even after another homepage item is copied", async (url) => {
    const resolve = async () => ({url, title: "Shop gift", price: null, store: "homepage.example.com", icon: "store"});
    const first = await addListItem(hazel, ids.hazel, {kind: "link", link: url}, {...services, resolve});
    const second = await addListItem(hazel, ids.hazel, {kind: "link", link: url}, {...services, resolve});
    await addListItem(clover, ids.clover, {kind: "link", link: url}, {...services, resolve});
    expect(await onList(clover, ids.hazel, first.id)).toBe(false);
    const copied = await copyListItem(clover, first.id, {}, services);
    expect(await onList(clover, ids.hazel, first.id)).toBe(true);
    expect(await onList(clover, ids.hazel, second.id)).toBe(false);
    await removeListItem(clover, ids.clover, copied.item.id, services);
  });

  it("refuses your own list, another family's things, missing things and bad input", async () => {
    const own = await addListItem(clover, ids.clover, {kind: "note", title: "Bird feeder"});
    await expect(copyListItem(clover, own.id, {}, services)).rejects.toMatchObject({code: "forbidden"});
    const source = await storeLink("Candle", "https://gift.example.com/candle");
    await expect(copyListItem(outsider, source.id, {}, services)).rejects.toMatchObject({code: "not-found"});
    await expect(copyListItem(clover, randomUUID(), {}, services)).rejects.toMatchObject({code: "not-found"});
    await expect(copyListItem(clover, "not-an-id", {}, services)).rejects.toMatchObject({code: "not-found"});
    await expect(copyListItem(clover, source.id, {price: "lots"}, services)).rejects.toMatchObject({code: "invalid-item"});
    await expect(copyListItem({...clover, actingAs: ids.bramble}, source.id, {}, services)).rejects.toMatchObject({code: "forbidden"});
    expect(await onList(clover, ids.hazel, source.id)).toBe(false);
  });
});
