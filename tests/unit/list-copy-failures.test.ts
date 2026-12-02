import {randomUUID} from "node:crypto";
import {beforeEach, expect, it, vi} from "vitest";
import {copyListItem, undoListCopy} from "../../src/server/lists/items";
import type {ListPhotoStorage} from "../../src/server/lists/photo-storage";
import type {items} from "../../src/server/db/schema";

const db = vi.hoisted(() => ({
  withFamily: vi.fn(), requireListActor: vi.fn(), requireListEditor: vi.fn(), requireListPerson: vi.fn(),
  requireListItem: vi.fn(), insert: vi.fn(), update: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("../../src/server/db/client", () => ({withFamily: db.withFamily}));
vi.mock("../../src/server/lists/access", async (original) => ({
  ...await original<typeof import("../../src/server/lists/access")>(),
  requireListActor: db.requireListActor, requireListEditor: db.requireListEditor, requireListPerson: db.requireListPerson,
}));
vi.mock("../../src/server/lists/item-records", async (original) => ({
  ...await original<typeof import("../../src/server/lists/item-records")>(), requireListItem: db.requireListItem,
}));
vi.mock("../../src/server/lists/claims", () => ({getClaimDestination: async () => null, clearItemClaim: async () => undefined}));

const familyId = randomUUID();
const ownerId = randomUUID();
const sourceId = randomUUID();
const copyId = randomUUID();
const viewer = {familyId, personId: ownerId, actingAs: ownerId, sessionId: randomUUID()};
const source: typeof items.$inferSelect = {
  id: sourceId, familyId, ownerId: randomUUID(), kind: "photo", title: "Scarf", note: null, url: null, store: null,
  price: null, imageKey: `wishlist/${familyId}/${randomUUID()}.webp`, preview: null, starred: false,
  position: 0, copiedFromItemId: null, archivedAt: null, createdAt: new Date(), updatedAt: new Date(),
};

beforeEach(() => {
  vi.resetAllMocks();
  db.withFamily.mockImplementation(async (_family, action) => action({
    select: () => ({from: () => ({where: () => ({limit: async () => []})})}),
    insert: db.insert, update: db.update,
  }));
  db.requireListActor.mockResolvedValue(viewer);
  db.requireListItem.mockResolvedValue(source);
});

it.each(["read", "write", "missing", "empty", "stream"])("aborts before inserting when photo copying fails (%s)", async (failure) => {
  const storage: ListPhotoStorage = {
    get: vi.fn(async () => {
      if (failure === "read") throw new Error("offline");
      if (failure === "missing") return null;
      if (failure === "empty") return new Uint8Array();
      if (failure === "stream") return new ReadableStream({start(controller) { controller.error(new Error("interrupted")); }});
      return Uint8Array.from([1, 2, 3]);
    }),
    put: vi.fn(async () => { throw new Error("offline"); }),
    remove: vi.fn(),
  };
  await expect(copyListItem(viewer, sourceId, {}, {storage})).rejects.toMatchObject({code: "storage-unavailable"});
  expect(db.insert).not.toHaveBeenCalled();
  expect(db.withFamily).toHaveBeenCalledTimes(1);
});

it.each([null, randomUUID()])("refuses Undo when the own item has another source (%s)", async (copiedFromItemId) => {
  db.requireListItem.mockResolvedValue({...source, id: copyId, ownerId, copiedFromItemId});
  await expect(undoListCopy(viewer, ownerId, copyId, sourceId)).rejects.toMatchObject({code: "not-found"});
  expect(db.update).not.toHaveBeenCalled();
});

it("refuses Undo without a source instead of deleting an arbitrary own item", async () => {
  await expect(undoListCopy(viewer, ownerId, copyId, undefined as unknown as string)).rejects.toMatchObject({code: "not-found"});
  expect(db.withFamily).not.toHaveBeenCalled();
  expect(db.update).not.toHaveBeenCalled();
});

it("removes the verified copy through the usual removal path", async () => {
  db.requireListItem.mockResolvedValue({...source, id: copyId, ownerId, copiedFromItemId: sourceId, imageKey: null});
  const where = vi.fn(async () => undefined);
  const set = vi.fn(() => ({where}));
  db.update.mockReturnValue({set});
  await undoListCopy(viewer, ownerId, copyId, sourceId);
  expect(db.requireListEditor).toHaveBeenCalledWith(expect.anything(), viewer, ownerId, true);
  expect(set).toHaveBeenCalledWith({archivedAt: expect.any(Date), imageKey: null, preview: null});
  expect(where).toHaveBeenCalledOnce();
});
