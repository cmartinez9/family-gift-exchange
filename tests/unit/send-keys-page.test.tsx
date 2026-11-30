import type {ReactNode} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {NextIntlClientProvider} from "next-intl";
import {beforeEach, expect, it, vi} from "vitest";
import en from "../../messages/en.json";
import {renderServerTree} from "../helpers/render-server";

const {readiness, unsentKeys} = vi.hoisted(() => ({readiness: vi.fn(), unsentKeys: vi.fn()}));
vi.mock("next/navigation", () => ({notFound: () => { throw new Error("not found"); }, usePathname: () => "/en/family/keys"}));
vi.mock("next-intl/server", async () => {
  const {createTranslator} = await import("next-intl");
  return {getLocale: async () => "en", getFormatter: async () => ({}),
    getTranslations: async (namespace: keyof typeof en) => createTranslator({locale: "en", messages: en, namespace})};
});
vi.mock("@/server/auth", () => ({requireViewer: async () => ({familyId: "family", personId: "organizer"})}));
vi.mock("@/server/auth/families", () => ({readiness, unsentKeys}));
vi.mock("@/server/auth/request", () => ({appOrigin: () => "https://gift.example"}));
vi.mock("@/server/db/client", () => ({withFamily: async (_id: string, action: (tx: object) => unknown) => action({})}));
vi.mock("../../src/app/[locale]/family/actions", () => ({prepareKey: vi.fn(), sentKey: vi.fn()}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({href, children}: {href: string; children: ReactNode}) => <a href={href}>{children}</a>,
  useRouter: () => ({push: vi.fn()}),
}));

const {default: KeysPage} = await import("../../src/app/[locale]/family/keys/page");

const members = [
  {id: "organizer", name: "Rowan", helperId: null, joinedAt: new Date("2026-11-01")},
  {id: "robin", name: "Robin", helperId: null, joinedAt: null},
  {id: "grandma", name: "Grandma", helperId: null, joinedAt: null},
];

function board(status: "setup" | "drawn" | "closed") {
  return {familyName: "Riveras", exchangeId: "exchange", canSendKeys: true, members, sent: [], requests: [],
    constraintsOpen: status === "setup", drawn: status === "drawn"};
}

async function page() {
  const tree = await renderServerTree(await KeysPage());
  return renderToStaticMarkup(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC">{tree}</NextIntlClientProvider>);
}

const step = en.draw.setup.progress.replace("{step}", "5").replace("{total}", "5");

beforeEach(() => {
  readiness.mockReset();
  unsentKeys.mockReset().mockResolvedValue([]);
});

it("offers Finish later and Home's promise only while someone in the draw still has a key to send", async () => {
  readiness.mockResolvedValue(board("drawn"));
  unsentKeys.mockResolvedValue([{id: "robin", name: "Robin"}]);
  const markup = await page();
  expect(markup).toContain(en.draw.keys.finishLater);
  expect(markup).toContain(en.draw.keys.laterHint);
  expect(markup).toContain(step);
  expect(markup).toContain('href="/exchanges/exchange/manage/draw"');
});

it("reads Done with no promise once Home has no keys card to show, even with people still unsent", async () => {
  // Grandma is left out of the draw, so Home has nothing to bring the organizer back for
  readiness.mockResolvedValue(board("drawn"));
  const drawn = await page();
  expect(drawn).toContain(`>${en.draw.keys.done}<`);
  expect(drawn).not.toContain(en.draw.keys.finishLater);
  expect(drawn).not.toContain(en.draw.keys.laterHint);

  // before the draw Home shows no keys card either
  readiness.mockResolvedValue(board("setup"));
  const setup = await page();
  expect(setup).toContain(`>${en.draw.keys.done}<`);
  expect(setup).not.toContain(en.draw.keys.laterHint);
  expect(setup).not.toContain(step);
  expect(setup).not.toContain("/manage/draw");
});

it("falls back to Family, not the closed exchange's draw step, once the season is closed", async () => {
  readiness.mockResolvedValue(board("closed"));
  const markup = await page();
  expect(markup).toContain('href="/family"');
  expect(markup).not.toContain("/manage/draw");
  expect(markup).not.toContain(step);
  expect(markup).not.toContain(en.draw.keys.laterHint);
});
