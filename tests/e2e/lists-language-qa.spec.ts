import {randomUUID} from "node:crypto";
import {writeFileSync} from "node:fs";
import {expect, test, type BrowserContext, type Page} from "@playwright/test";
import {eq} from "drizzle-orm";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {exchanges, families, participants, people} from "../../src/server/db/schema";
import {pinCredentials} from "../../src/server/auth/schema";
import {hashPin} from "../../src/server/auth/pin";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {issueKey} from "../../src/server/auth/access";
import {assignments, drawRuleSnapshots} from "../../src/server/draw/schema";
import {drawSeal, sealText} from "../../src/server/draw/sealing";
import {requireIssuedKey} from "../helpers/issued-key";
import {layoutProblems, settle} from "../helpers/largest-text";
import {typePin} from "../helpers/pin-pad";

test.use({viewport: {width: 390, height: 844}, reducedMotion: "reduce"});

async function fixture(context: BrowserContext, origin: string) {
  const database = connectDatabase(process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL!);
  const familyId = randomUUID(), exchangeId = randomUUID();
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  const key = Buffer.from(process.env.E2E_ASSIGNMENT_ENCRYPTION_KEY!, "base64");
  await database.db.insert(families).values({id: familyId, name: "Familia de prueba"});
  await database.db.insert(people).values(ids.map((id, i) => ({familyId, id, displayName: ["Diego", "Inés", "Tomás"][i],
    role: i === 0 ? "organizer" as const : "member" as const})));
  const pinHash = await hashPin(process.env.E2E_AUTH_SECRET!, "4268");
  await database.db.insert(pinCredentials).values({familyId, personId: ids[0], pinHash, joinedAt: new Date(), changedAt: new Date()});
  const next = new Map(ids.map((id, i) => [id, ids[(i + 1) % ids.length]]));
  await database.db.insert(exchanges).values({familyId, id: exchangeId, name: "Navidad 2026", giftDay: "2026-12-24",
    listDeadline: "2026-12-10", status: "drawn", drawVersion: 1, seal: drawSeal(key, familyId, exchangeId, 1, next)});
  await database.db.insert(participants).values(ids.map((personId) => ({familyId, exchangeId, personId, status: "in" as const, seenVersion: 1})));
  await database.db.insert(drawRuleSnapshots).values({familyId, exchangeId, roster: ids.map((id) => ({id, helperId: null, householdId: null})), keepApart: []});
  await database.db.insert(assignments).values(ids.map((giverId) => ({familyId, exchangeId, giverId, version: 1,
    recipientSealed: sealText(key, {familyId, exchangeId, giverId, version: 1, field: "assignment"}, next.get(giverId)!)})));
  const token = secret();
  const session = await runForFamily(database.db, familyId, (tx) => createSession(tx, familyId, ids[0], digest(token), "iphone", new Date()));
  await context.addCookies([
    {name: "__Host-fge-session", value: session.cookie, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
    {name: "__Host-fge-family", value: familyId, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
    {name: "__Host-fge-device", value: token, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
  ]);
  const viewer = {familyId, personId: ids[0], actingAs: ids[0], sessionId: session.id, isOrganizer: true};
  const issued = requireIssuedKey(await runForFamily(database.db, familyId, (tx) => issueKey(tx, viewer, ids[1], "share", process.env.E2E_AUTH_SECRET!, new Date())));
  return {ownerId: ids[0], familyId, exchangeId, keyPath: `/es/key/${familyId}~${issued.token}`, async close() {
    await database.db.delete(families).where(eq(families.id, familyId));
    await database.close();
  }};
}

async function save(page: Page, action: () => Promise<unknown>) {
  const response = page.waitForResponse((res) => res.request().method() === "POST");
  await action();
  expect((await response).ok()).toBe(true);
}

async function photograph(page: Page, name: string) {
  await settle(page);
  await page.screenshot({path: test.info().outputPath(name + ".png"), fullPage: true});
}

for (const locale of ["en", "es"] as const) {
  test(`empty My list opens sizes and You retains every saved size in ${locale}`, async ({page, context, baseURL}) => {
    const f = await fixture(context, new URL(baseURL!).origin);
    const t = locale === "en" ? en : es;
    const summaries: Record<string, string> = {};
    const profilePath = `/${locale}/lists/${f.ownerId}/profile`;
    async function checkBoth(expected: string, stage: string) {
      for (const path of [`/${locale}/lists/${f.ownerId}`, `/${locale}/account`]) {
        await page.goto(path);
        const row = page.getByRole("link", {name: new RegExp(`^${t.lists.mySizes}`)});
        await expect(row).toContainText(expected);
        summaries[stage + path] = await row.innerText();
        await photograph(page, `${locale}-${stage}-${path.endsWith("account") ? "you" : "empty-list"}`);
        expect(await layoutProblems(page)).toEqual([]);
      }
    }
    try {
      await page.goto(`/${locale}/lists/${f.ownerId}`);
      await expect(page.getByRole("heading", {name: t.lists.emptyTitle, exact: true})).toBeVisible();
      const sizes = page.getByRole("link", {name: new RegExp(`^${t.lists.mySizes}`)});
      await expect(sizes).toContainText(t.lists.sizesEmpty);
      await photograph(page, `${locale}-empty-list-with-sizes`);
      await sizes.click();
      await expect(page).toHaveURL(new RegExp(profilePath + "$"));
      await save(page, () => page.getByRole("group", {name: t.lists.size.tops, exact: true}).getByText("M", {exact: true}).click());
      await save(page, () => page.getByRole("group", {name: t.lists.size.bottoms, exact: true}).getByText("L", {exact: true}).click());
      await save(page, () => page.getByLabel(t.lists.size.shoeSystem).selectOption("us-men"));
      const shoes = page.getByLabel(t.lists.size.shoes, {exact: true});
      await shoes.fill("9");
      await save(page, () => shoes.blur());
      await checkBoth(locale === "en" ? "Tops M · Bottoms L · Shoes 9" : "Arriba M · Abajo L · Zapatos 9", "letter-sizes");
      await page.goto(profilePath);
      await page.getByRole("button", {name: t.lists.waistAndLength, exact: true}).click();
      const waist = page.getByLabel(t.lists.size.waist, {exact: true});
      await waist.fill("32");
      await save(page, () => waist.blur());
      const length = page.getByLabel(t.lists.size.length, {exact: true});
      await length.fill("30");
      await save(page, () => length.blur());
      await page.setViewportSize({width: 195, height: 422});
      await checkBoth(locale === "en" ? "Tops M · Bottoms L · Waist 32 · Inseam 30 · Shoes 9" : "Arriba M · Abajo L · Cintura 32 · Largo 30 · Zapatos 9", "all-sizes-200");
      await page.goto(profilePath);
      await save(page, () => page.getByRole("switch", {name: t.lists.noClothes, exact: true}).click());
      await checkBoth(t.lists.noClothes, "no-clothes");
      writeFileSync(test.info().outputPath(`${locale}-saved-size-summaries.json`), JSON.stringify(summaries, null, 2));
    } finally { await f.close(); }
  });
}

test("Spanish personal-key and returning greetings show punctuation and exchange wording reads naturally", async ({page, context, browser, baseURL}) => {
  const f = await fixture(context, new URL(baseURL!).origin);
  const guest = await browser.newContext({baseURL, viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, reducedMotion: "reduce"});
  const ines = await guest.newPage();
  const text: Record<string, string> = {};
  try {
    await ines.goto(f.keyPath);
    await expect(ines.locator("[data-greeting]")).toBeVisible();
    await expect(ines.locator("[data-greeting]")).toHaveText("¡HOLA, Inés!");
    // The punctuation must be drawn too, not only present in the accessible title.
    const greeting = ines.locator("[data-greeting]");
    await photograph(ines, "es-ines-key-greeting");
    await expect(greeting.locator("[data-stitched]").first().locator("svg")).toHaveCount(1);
    await ines.setViewportSize({width: 195, height: 422});
    await photograph(ines, "es-ines-key-greeting-200");
    expect(await layoutProblems(ines)).toEqual([]);
    text.keyGreeting = await greeting.textContent() ?? "";
    await ines.getByRole("button", {name: es.getIn.hello.yes, exact: true}).click();
    await expect(ines.getByRole("heading", {name: es.getIn.pin.makeTitle})).toBeVisible();
    await typePin(ines, "4268");
    await expect(ines.getByRole("heading", {name: es.getIn.pin.againTitle})).toBeVisible();
    await typePin(ines, "4268");
    await expect(ines.getByRole("heading", {name: es.getIn.face.title})).toBeVisible();
    await ines.getByRole("link", {name: es.auth.notNow, exact: true}).click();
    // A drawn exchange keeps /welcome open for the person reveal instead of redirecting to sizes.
    await expect(ines).toHaveURL(/\/es\/welcome(?:\/|$)/);
    await ines.goto("/es/welcome/done");
    await expect(ines.getByRole("heading", {name: "¡TODO LISTO!", exact: true})).toBeVisible();
    await photograph(ines, "es-welcome-done-punctuation-200");
    await ines.goto("/es/account");
    await ines.getByRole("button", {name: es.getIn.you.signOut, exact: true}).click();
    await expect(ines).toHaveURL(/\/es\/sign-in$/);
    await expect(ines.locator("[data-greeting]")).toBeVisible();
    await expect(ines.locator("[data-greeting]")).toHaveText("¡HOLA, Inés!");
    await photograph(ines, "es-returning-greeting-200");
    await page.goto(`/es/exchanges/${f.exchangeId}/manage/details`);
    await expect(page.getByText("Listas terminadas para el", {exact: true})).toBeVisible();
    text.deadline = "Listas terminadas para el " + await page.getByLabel(es.draw.listsDue, {exact: true}).inputValue();
    await photograph(page, "es-exchange-deadline-wording");
    await page.goto(`/es/exchanges/${f.exchangeId}/manage`);
    const ready = page.getByRole("region", {name: "Listas terminadas", exact: true});
    await expect(ready).toContainText("Un copo encendido es una lista terminada: 0 de 3.");
    text.readiness = await ready.innerText();
    await photograph(page, "es-exchange-readiness-wording");
    writeFileSync(test.info().outputPath("es-visible-wording.json"), JSON.stringify(text, null, 2));
  } finally { await guest.close(); await f.close(); }
});
