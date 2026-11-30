import {mkdirSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {join} from "node:path";
import {expect, test, type BrowserContext, type Page} from "@playwright/test";
import {eq} from "drizzle-orm";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {exchanges, families, items, participants, people} from "../../src/server/db/schema";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {assignments, drawRuleSnapshots} from "../../src/server/draw/schema";
import {drawSeal, sealText} from "../../src/server/draw/sealing";

// Back goes to the screen you came from and names it: a person's list opened from Home says Home, the
// same list opened from Family says Family. With nothing to go back through (a direct link, a reload),
// it names the list's parent, Family. On a phone, in English and Spanish. Screens are saved to
// E2E_EVIDENCE_DIR (default test-results/back-navigation/).
const names = ["Holly", "Cedar", "Juniper", "Maple"] as const;
type Name = (typeof names)[number];
const messages = {en, es} as const;
const shots = process.env.E2E_EVIDENCE_DIR || join("test-results", "back-navigation");

/** A drawn exchange: Cedar has opened his person, Juniper, and everyone has a list. */
async function family() {
  const database = connectDatabase((process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL)!);
  const familyId = randomUUID();
  const exchangeId = randomUUID();
  const ids = Object.fromEntries(names.map((name) => [name, randomUUID()])) as Record<Name, string>;
  const playing = names.map((name) => ids[name]);
  const next = new Map(playing.map((id, index) => [id, playing[(index + 1) % playing.length]]));
  const key = Buffer.from(process.env.E2E_ASSIGNMENT_ENCRYPTION_KEY!, "base64");
  await database.db.insert(families).values({id: familyId, name: `Evergreen ${familyId.slice(0, 4)}`});
  await database.db.insert(people).values(names.map((name) => ({familyId, id: ids[name], displayName: name,
    role: name === "Holly" ? "organizer" as const : "member" as const})));
  await database.db.insert(exchanges).values({familyId, id: exchangeId, name: "Christmas 2026", giftDay: "2026-12-24",
    giftTime: "19:00", place: "Maple's house", budgetAmount: "40", listDeadline: "2026-12-10", status: "drawn",
    drawVersion: 1, seal: drawSeal(key, familyId, exchangeId, 1, next)});
  await database.db.insert(participants).values(playing.map((personId) => ({familyId, exchangeId, personId, status: "in" as const,
    seenVersion: personId === ids.Cedar ? 1 : null})));
  await database.db.insert(drawRuleSnapshots).values({familyId, exchangeId,
    roster: playing.map((id) => ({id, helperId: null, householdId: null})), keepApart: []});
  await database.db.insert(assignments).values(playing.map((giverId) => ({familyId, exchangeId, giverId, version: 1,
    recipientSealed: sealText(key, {familyId, exchangeId, giverId, version: 1, field: "assignment"}, next.get(giverId)!)})));
  await database.db.insert(items).values(names.map((name, position) => ({familyId, ownerId: ids[name], kind: "note" as const,
    title: `${name}'s wool scarf`, position})));

  return {ids, async signIn(context: BrowserContext, origin: string, name: Name) {
    const token = secret();
    const session = await runForFamily(database.db, familyId, (tx) => createSession(tx, familyId, ids[name], digest(token), "iphone", new Date()));
    await context.addCookies([
      {name: "__Host-fge-session", value: session.cookie, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
      {name: "__Host-fge-family", value: familyId, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
      {name: "__Host-fge-device", value: token, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
    ]);
  }, async close() {
    await database.db.delete(families).where(eq(families.id, familyId));
    await database.close();
  }};
}

type Family = Awaited<ReturnType<typeof family>>;

function backRow(page: Page, t: (typeof messages)["en"], to: string) {
  return page.locator("[data-back-row]").getByRole("link", {name: `${t.ui.back} ${to}`, exact: true});
}

async function shoot(page: Page, name: string) {
  const folder = join(shots, test.info().project.name);
  mkdirSync(folder, {recursive: true});
  await page.screenshot({path: join(folder, `${name}.png`)});
}

for (const language of ["en", "es"] as const) {
  test.describe(`back in ${language}`, () => {
    const t = messages[language];
    const path = (pathname = "") => `/${language}${pathname}`;
    const listOf = (name: string) => t.lists.namedList.replace("{name}", name);
    const home = () => page.getByRole("heading", {level: 1, name: t.ui.tabs.home, exact: true});
    let fixture: Family;
    let page: Page;

    test.beforeEach(async ({page: phone, context, baseURL}) => {
      fixture = await family();
      await fixture.signIn(context, baseURL!, "Cedar");
      page = phone;
    });
    test.afterEach(async () => fixture.close());

    test("your person's list opened from Home goes back to Home", async () => {
      await page.goto(path());
      await expect(home()).toBeVisible();
      await page.getByRole("link", {name: new RegExp(t.lists.openPerson.replace("{name}", "Juniper"))}).click();
      await expect(page.getByRole("heading", {level: 1, name: listOf("Juniper")})).toBeVisible();
      const back = backRow(page, t, t.ui.tabs.home);
      await expect(back).toBeVisible();
      await shoot(page, `${language}-home-person-list`);
      await back.click();
      await expect(home()).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/${language}$`));
    });

    test("a list opened from Family goes back to Family", async () => {
      await page.goto(path());
      await page.getByRole("navigation", {name: t.ui.tabs.label}).getByRole("link", {name: t.ui.tabs.family}).click();
      await expect(page.getByRole("heading", {level: 1, name: t.lists.familyLists})).toBeVisible();
      await page.getByRole("link", {name: new RegExp(`^Maple`)}).click();
      await expect(page.getByRole("heading", {level: 1, name: listOf("Maple")})).toBeVisible();
      const back = backRow(page, t, t.lists.familyLists);
      await expect(back).toBeVisible();
      await shoot(page, `${language}-family-list`);
      await back.click();
      await expect(page.getByRole("heading", {level: 1, name: t.lists.familyLists})).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/${language}/lists$`));
    });

    test("each screen keeps its own way back on the way down and up", async () => {
      await page.goto(path());
      await page.getByRole("link", {name: t.homeScreen.you}).click();
      await page.getByRole("link", {name: new RegExp(`^${t.getIn.you.getting}`)}).click();
      await expect(page.getByRole("heading", {level: 1, name: t.lists.getting})).toBeVisible();
      // things I'm getting names its parent Home; you came from your account
      await backRow(page, t, t.getIn.you.label).click();
      await expect(backRow(page, t, t.ui.tabs.home)).toBeVisible();
      await backRow(page, t, t.ui.tabs.home).click();
      await expect(home()).toBeVisible();
    });

    test("with nothing to go back through, a list goes back to Family", async () => {
      await page.goto(path(`/lists/${fixture.ids.Maple}`));
      await expect(page.getByRole("heading", {level: 1, name: listOf("Maple")})).toBeVisible();
      await expect(backRow(page, t, t.lists.familyLists)).toBeVisible();
      await shoot(page, `${language}-direct-list`);

      // a reload forgets the way you came, like opening the link again
      await page.goto(path());
      await page.getByRole("link", {name: new RegExp(t.lists.openPerson.replace("{name}", "Juniper"))}).click();
      await expect(backRow(page, t, t.ui.tabs.home)).toBeVisible();
      await page.reload();
      const back = backRow(page, t, t.lists.familyLists);
      await expect(back).toBeVisible();
      await back.click();
      await expect(page.getByRole("heading", {level: 1, name: t.lists.familyLists})).toBeVisible();
    });
  });
}
