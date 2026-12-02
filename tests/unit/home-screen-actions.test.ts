import {beforeEach, expect, it, vi} from "vitest";
import type {Viewer} from "../../src/server/auth";
import {hideSetup, rememberAdded} from "../../src/components/home-screen/actions";

const server = vi.hoisted(() => ({
  getViewer: vi.fn(), withFamily: vi.fn(), closeSetup: vi.fn(), rememberHomeScreenAdded: vi.fn(),
  closed: new Map<string, Date | null>(), added: new Map<string, Date>(),
}));
vi.mock("@/server/auth", () => ({getViewer: server.getViewer}));
vi.mock("@/server/db/client", () => ({withFamily: server.withFamily}));
vi.mock("@/server/auth/home-screen", () => ({
  closeSetup: server.closeSetup, rememberHomeScreenAdded: server.rememberHomeScreenAdded, rememberStandalone: vi.fn(),
}));

const viewer: Viewer = {
  familyId: "family", personId: "marisol", actingAs: "tomas", sessionId: "session", isOrganizer: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  server.closed.clear();
  server.added.clear();
  server.getViewer.mockResolvedValue(viewer);
  server.withFamily.mockImplementation(async (_family: string, action: (tx: object) => Promise<unknown>) => action({}));
  server.closeSetup.mockImplementation(async (_tx, current: Viewer, when: Date | null) => {
    server.closed.set(current.actingAs, when);
  });
  server.rememberHomeScreenAdded.mockImplementation(async (_tx, current: Viewer, when: Date) => {
    server.added.set(current.actingAs, when);
  });
});

it("hides and restores setup for the originating profile while it is still active", async () => {
  await hideSetup("tomas", true);
  expect(server.closed.get("tomas")).toBeInstanceOf(Date);
  await hideSetup("tomas", false);
  expect(server.closed.get("tomas")).toBeNull();
  expect(server.closed.has("marisol")).toBe(false);
});

it.each([true, false])("refuses a stale setup action after returning to the helper (hidden: %s)", async (hidden) => {
  await hideSetup("tomas", true);
  const closedAt = server.closed.get("tomas");
  server.getViewer.mockResolvedValue({...viewer, actingAs: "marisol"});
  server.closeSetup.mockClear();

  await hideSetup("tomas", hidden);
  expect(server.closeSetup).not.toHaveBeenCalled();
  expect(server.closed.get("tomas")).toBe(closedAt);
  expect(server.closed.has("marisol")).toBe(false);
});

it("remembers I added it for the profile that opened the guide", async () => {
  await expect(rememberAdded("tomas")).resolves.toBe(true);
  expect(server.added.get("tomas")).toBeInstanceOf(Date);
  expect(server.added.has("marisol")).toBe(false);
});

it("refuses a guide save after another tab changes the active profile", async () => {
  server.getViewer.mockResolvedValue({...viewer, actingAs: "marisol"});
  await expect(rememberAdded("tomas")).resolves.toBe(false);
  expect(server.withFamily).not.toHaveBeenCalled();
  expect(server.added.size).toBe(0);
});

it("reports failure after the guide's session is revoked", async () => {
  server.getViewer.mockResolvedValue(null);
  await expect(rememberAdded("tomas")).resolves.toBe(false);
  await hideSetup("tomas", false);
  expect(server.withFamily).not.toHaveBeenCalled();
});

it("refuses persistence from a borrowed phone", async () => {
  server.getViewer.mockResolvedValue({...viewer, borrowed: {lenderSessionId: "lender", lenderPersonId: "rosa", hidden: false}});
  await expect(rememberAdded("tomas")).resolves.toBe(false);
  await hideSetup("tomas", true);
  expect(server.withFamily).not.toHaveBeenCalled();
});

it("refuses to assign a guide opened while signed out to a later viewer", async () => {
  await expect(rememberAdded(null)).resolves.toBe(false);
  expect(server.withFamily).not.toHaveBeenCalled();
});
