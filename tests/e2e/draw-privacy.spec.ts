import {randomUUID} from "node:crypto";
import {expect, test, type Page, type TestInfo} from "@playwright/test";
import {eq} from "drizzle-orm";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {connectDatabase} from "../../src/server/db/database";
import {exchanges, families} from "../../src/server/db/schema";
import {assignments, drawOpenings} from "../../src/server/draw/schema";

const names = ["Cedarfox", "Moonfinch", "Amberpine", "Silverfern"];
const database = () => connectDatabase((process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL)!);

async function readyFamily(page: Page, sittingOut = false) {
  await page.goto("/en/start");
  await page.getByLabel("Organizer invitation code").fill(process.env.E2E_ORGANIZER_INVITE_CODE!);
  await page.getByLabel("Family or exchange name").fill(`Privacy ${randomUUID().slice(0, 8)}`);
  await page.getByLabel("Your name or nickname").fill(names[0]);
  await page.getByLabel("4-digit PIN", {exact: true}).fill("4268");
  await page.getByLabel("Type the PIN again").fill("4268");
  await page.getByRole("button", {name: "Create my family"}).click();
  await page.getByRole("link", {name: "Not now"}).click();
  await page.getByRole("link", {name: en.draw.setup.startExchange}).click();
  await expect(page.getByRole("heading", {name: en.draw.setup.exchangeTitle, exact: true})).toBeVisible();
  await expect(page).toHaveURL(/\/exchanges\/[^/]+\/manage(?:\/details)?$/);
  const manage = page.url().replace(/\/details$/, "");
  const familyId = (await page.context().cookies()).find(({name}) => name === "__Host-fge-session")!.value.split(".")[0];
  const exchangeId = manage.match(/exchanges\/([^/]+)/)![1];
  await page.getByLabel("Exchange name", {exact: true}).fill("Private winter exchange");
  await page.getByRole("button", {name: en.draw.setup.nextPeople, exact: true}).click();
  await page.getByLabel(en.draw.setup.addName, {exact: true}).fill([...names.slice(1), ...(sittingOut ? ["Willowcrest"] : [])].join(", "));
  await page.getByRole("button", {name: en.draw.setup.add, exact: true}).click();
  await expect(page.getByRole("checkbox", {name: names[3], exact: true})).toBeChecked();
  if (sittingOut) await page.getByRole("checkbox", {name: new RegExp(names[0])}).uncheck();
  await page.getByRole("button", {name: en.draw.setup.nextHouses, exact: true}).click();
  await page.getByRole("link", {name: en.draw.setup.nextDraw, exact: true}).click();
  await expect(page.getByRole("heading", {name: en.draw.ready, exact: true})).toBeVisible();
  return {familyId, exchangeId, manage};
}

async function cleanup(familyId: string) {
  const db = database();
  try { await db.db.delete(families).where(eq(families.id, familyId)); }
  finally { await db.close(); }
}

async function capture(page: Page, info: TestInfo, name: string) {
  await page.screenshot({path: info.outputPath(`${name}.png`), fullPage: true});
}

for (const locale of ["en", "es"] as const) {
  test(`${locale}: draw goes directly to a private seal and remains private on revisit and member preview`, async ({page}, info) => {
    const messages = locale === "en" ? en : es;
    // Exercise the ordinary-motion path that previously played the ceremony,
    // as well as the reduced-motion path and an organizer who is sitting out.
    await page.emulateMedia({reducedMotion: locale === "en" ? "no-preference" : "reduce"});
    const family = await readyFamily(page, locale === "es");
    const db = database();
    try {
      const drawPath = new URL(family.manage).pathname.replace("/en/", `/${locale}/`) + "/draw";
      await page.goto(drawPath);
      await capture(page, info, `${locale}-ready`);
      await page.evaluate(() => {
        const frames: {ms: number; text: string}[] = [];
        const start = performance.now();
        const sample = () => {
          const text = document.querySelector("main")?.textContent ?? "";
          if (frames.at(-1)?.text !== text) frames.push({ms: performance.now() - start, text});
        };
        const observer = new MutationObserver(sample);
        observer.observe(document.body, {subtree: true, childList: true, characterData: true});
        sample();
        Object.assign(window, {drawPrivacyFrames: frames, drawPrivacyObserver: observer});
      });
      const response = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === drawPath);
      await page.getByRole("button", {name: messages.draw.drawNames, exact: true}).click();
      await response;
      // A ceremony would keep this heading hidden for six seconds after success.
      await expect(page.getByRole("heading", {name: messages.draw.setup.sealedTitle, exact: true})).toBeVisible({timeout: 1500});
      const seal = page.getByText(new RegExp("^" + messages.draw.seal.replace("{code}", "[A-Z0-9]{4}-[A-Z0-9]{4}") + "$"));
      await expect(seal).toBeVisible();
      const initialSeal = await seal.innerText();
      await capture(page, info, `${locale}-sealed-immediately`);
      await page.waitForTimeout(6500);
      const frames = await page.evaluate(() => {
        const state = window as unknown as {drawPrivacyObserver: MutationObserver; drawPrivacyFrames: {ms: number; text: string}[]};
        state.drawPrivacyObserver.disconnect();
        return state.drawPrivacyFrames;
      });
      await info.attach(`${locale}-rendered-transition`, {body: JSON.stringify(frames, null, 2), contentType: "application/json"});
      for (const frame of frames) {
        for (const name of [...names, "Willowcrest"]) expect(frame.text).not.toContain(name);
        expect(frame.text).not.toMatch(/Skip the animation|Winding one loop|Knitting it closed/);
      }
      await page.reload();
      await expect(seal).toHaveText(initialSeal);
      await expect(page.getByRole("heading", {name: messages.draw.setup.sealedTitle, exact: true})).toBeVisible();
      await page.getByRole("link", {name: messages.draw.setup.nextKeys, exact: true}).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/family/keys$`));
      await page.goBack();
      await expect(seal).toHaveText(initialSeal);
      await capture(page, info, `${locale}-sealed-after-return`);
      await page.goto(family.manage.replace("/en/", `/${locale}/`));
      await page.locator("summary").filter({hasText: messages.draw.previewLabel}).click();
      await page.getByRole("combobox", {name: messages.draw.personLabel, exact: true}).selectOption({label: names[1]});
      await page.getByRole("button", {name: messages.draw.previewButton, exact: true}).click();
      await expect(page.getByText(messages.draw.hiddenInPreview, {exact: true})).toHaveCount(2);
      for (const name of [names[0], names[2], names[3], "Willowcrest"]) await expect(page.getByRole("main")).not.toContainText(name);
      await capture(page, info, `${locale}-member-preview-hidden`);
      const persisted = {
        assignments: (await db.db.select().from(assignments).where(eq(assignments.exchangeId, family.exchangeId))).length,
        openings: (await db.db.select().from(drawOpenings).where(eq(drawOpenings.exchangeId, family.exchangeId))).length,
        version: (await db.db.select().from(exchanges).where(eq(exchanges.id, family.exchangeId)))[0].drawVersion,
      };
      expect(persisted).toEqual({assignments: 4, openings: 0, version: 1});
      await info.attach(`${locale}-persisted-draw`, {body: JSON.stringify(persisted, null, 2), contentType: "application/json"});
    } finally { await db.close(); await cleanup(family.familyId); }
  });
}

test("a stale ready screen cannot draw an invalid roster or falsely show a seal; correcting it allows retry", async ({page}, info) => {
  const family = await readyFamily(page);
  const other = await page.context().newPage();
  const db = database();
  try {
    await other.goto(`${family.manage}/people`);
    await other.getByRole("checkbox", {name: names[3], exact: true}).uncheck();
    await other.getByRole("button", {name: en.draw.setup.nextHouses, exact: true}).click();
    // Wait for the roster save before using its result in the other tab.
    await expect(other).toHaveURL("/en/family");
    await page.getByRole("button", {name: en.draw.drawNames, exact: true}).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText(en.draw.errors.drawImpossible);
    await expect(page.getByRole("heading", {name: en.draw.setup.sealedTitle, exact: true})).toHaveCount(0);
    expect(await db.db.select().from(assignments).where(eq(assignments.exchangeId, family.exchangeId))).toHaveLength(0);
    await capture(page, info, "stale-roster-rejected-without-seal");
    await page.reload();
    await expect(page.getByRole("button", {name: en.draw.drawNames, exact: true})).toBeDisabled();
    await expect(page.getByRole("heading", {name: en.draw.setup.notReadyTitle, exact: true})).toBeVisible();
    await capture(page, info, "invalid-roster-draw-disabled");
    await other.goto(`${family.manage}/people`);
    await other.getByRole("checkbox", {name: names[3], exact: true}).check();
    await other.getByRole("button", {name: en.draw.setup.nextHouses, exact: true}).click();
    await expect(other).toHaveURL("/en/family");
    await page.reload();
    await page.getByRole("button", {name: en.draw.drawNames, exact: true}).click();
    await expect(page.getByRole("heading", {name: en.draw.setup.sealedTitle, exact: true})).toBeVisible({timeout: 1500});
    await capture(page, info, "corrected-roster-retry-sealed");
  } finally { await other.close(); await db.close(); await cleanup(family.familyId); }
});
