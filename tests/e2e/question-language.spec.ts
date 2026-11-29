import {expect, test, type Page, type TestInfo} from "@playwright/test";
import {and, eq} from "drizzle-orm";
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {families, people} from "../../src/server/db/schema";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {openPerson} from "../helpers/open-person";
import {settle} from "../helpers/largest-text";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};

async function capture(page: Page, info: TestInfo, name: string) {
  await settle(page);
  const path = info.outputPath(`${name}.png`);
  await page.screenshot({path, fullPage: await page.locator("dialog[open]").count() === 0});
  await info.attach(name, {path, contentType: "image/png"});
}

for (const locale of ["es", "en"] as const) {
  test(`real exchange question ideas ${locale} to ${locale === "es" ? "en" : "es"}: double tap, all chips, edits and restored text`, async ({page, browser, baseURL}, info) => {
    test.setTimeout(180_000);
    const targetLocale = locale === "es" ? "en" : "es";
    const from = locale === "es" ? es.draw : en.draw;
    const to = targetLocale === "es" ? es.draw : en.draw;
    const database = connectDatabase((process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL)!);
    const readerContext = await browser.newContext({baseURL, viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, reducedMotion: "reduce"});
    let familyId: string | undefined;
    try {
      await page.emulateMedia({reducedMotion: "reduce"});
      await page.goto("/en/start");
      await page.getByLabel("Organizer invitation code").fill(process.env.E2E_ORGANIZER_INVITE_CODE!);
      await page.getByLabel("Family or exchange name").fill("Question language family");
      await page.getByLabel("Your name or nickname").fill("Rosa");
      await page.getByLabel("4-digit PIN").fill("4268");
      await page.getByLabel("Type the PIN again").fill("4268");
      await page.getByRole("button", {name: "Create my family"}).click();
      await page.getByRole("link", {name: "Not now"}).click();
      familyId = (await page.context().cookies()).find(({name}) => name === "__Host-fge-session")!.value.split(".")[0];
      await page.getByRole("link", {name: "Start with the exchange"}).click();
      await expect(page.getByRole("heading", {name: "What should we call it?", exact: true})).toBeVisible();
      const exchangeId = page.url().match(/exchanges\/([^/]+)/)![1];
      await page.getByRole("button", {name: en.draw.setup.nextPeople, exact: true}).click();
      await page.getByLabel("Add a name").fill("Elena, Ana, Beto");
      await page.getByRole("button", {name: "Add", exact: true}).click();
      await expect(page.getByRole("checkbox", {name: "Beto", exact: true})).toBeChecked();
      await page.getByRole("button", {name: en.draw.setup.nextHouses, exact: true}).click();
      await page.getByRole("link", {name: en.draw.setup.nextDraw, exact: true}).click();
      await page.getByRole("button", {name: "Draw names", exact: true}).click();
      await expect(page.getByRole("heading", {name: "Names are drawn"})).toBeVisible();
      await page.goto(`/${locale}/exchanges/${exchangeId}`);
      const recipient = await openPerson(page);
      const [person] = await database.db.select().from(people).where(and(eq(people.familyId, familyId), eq(people.displayName, recipient)));
      // Independent signed-in phone; session setup uses the same helper as existing browser tests.
      const token = secret();
      const session = await runForFamily(database.db, familyId, (tx) => createSession(tx, familyId!, person.id, digest(token), "iphone", new Date()));
      await readerContext.addCookies([
        {name: "__Host-fge-session", value: session.cookie, url: baseURL!, secure: true, httpOnly: true, sameSite: "Lax"},
        {name: "__Host-fge-device", value: token, url: baseURL!, secure: true, httpOnly: true, sameSite: "Lax"},
      ]);
      const reader = await readerContext.newPage();
      const readerUrl = `/${targetLocale}/exchanges/${exchangeId}?answer=1`;
      let sent = 0;
      async function receive(text: string, name: string) {
        await expect(page.getByRole("dialog")).toBeHidden();
        await reader.goto(readerUrl);
        await expect(reader.getByRole("heading", {level: 2, name: text, exact: true})).toBeVisible();
        await expect(reader.getByText("Rosa", {exact: false})).toHaveCount(0);
        await capture(reader, info, `${name}-reader-${targetLocale}`);
        await reader.getByLabel(to.answerLabel, {exact: true}).fill(`Answer ${++sent}`);
        await reader.getByRole("button", {name: to.answerButton, exact: true}).click();
        await expect(reader.getByLabel(to.answerLabel, {exact: true})).toHaveCount(0);
        await page.reload();
        await openPerson(page);
        await expect(page.getByText(`Answer ${sent}`, {exact: true})).toBeVisible();
      }
      async function ask() {
        await page.getByRole("button", {name: from.person.ask.replace("{name}", recipient), exact: true})
          .or(page.getByRole("button", {name: from.person.askForIdeas.replace("{name}", recipient), exact: true})).click();
        await expect(page.getByText(from.person.askLanguageNote, {exact: true})).toBeVisible();
      }
      for (const key of ["size", "color", "have"] as const) {
        await ask();
        const chip = page.getByRole("button", {name: from.person.suggestions[key], exact: true});
        await chip.click();
        await expect(chip).toHaveAttribute("aria-pressed", "true");
        if (key === "size") {
          await chip.click();
          await expect(chip).toHaveAttribute("aria-pressed", "false");
        }
        await expect(page.getByLabel(from.askLabel, {exact: true})).toHaveValue(from.person.suggestionText[key]);
        await expect(page.locator('input[name="suggestion"]')).toHaveValue(key);
        await capture(page, info, `${key}-asker-${locale}`);
        await page.getByRole("button", {name: from.askButton, exact: true}).click();
        await receive(to.person.suggestionText[key], key);
        await expect(page.locator('[data-question]').filter({hasText: from.person.suggestionText[key]})).toHaveCount(1);
      }
      await ask();
      await page.getByRole("button", {name: from.person.suggestions.size, exact: true}).click();
      const edited = locale === "es" ? "¿Qué talla de suéter usas?" : "What sweater size do you wear?";
      await page.getByLabel(from.askLabel, {exact: true}).fill(edited);
      await expect(page.getByRole("button", {name: from.person.suggestions.size, exact: true})).toHaveAttribute("aria-pressed", "false");
      await expect(page.locator('input[name="suggestion"]')).toHaveValue("");
      // Exercise the server guard as well: stale metadata must never discard an edit.
      await page.locator('input[name="suggestion"]').evaluate((element: HTMLInputElement) => { element.value = "size"; });
      await capture(page, info, `edited-asker-${locale}`);
      await page.getByRole("button", {name: from.askButton, exact: true}).click();
      await receive(edited, "edited-verbatim");

      await ask();
      await page.getByRole("button", {name: from.person.suggestions.size, exact: true}).click();
      await page.getByLabel(from.askLabel, {exact: true}).fill(from.person.suggestionText.color);
      await expect(page.getByRole("button", {name: from.person.suggestions.size, exact: true})).toHaveAttribute("aria-pressed", "false");
      await expect(page.getByRole("button", {name: from.person.suggestions.color, exact: true})).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator('input[name="suggestion"]')).toHaveValue("color");
      await page.getByRole("button", {name: from.askButton, exact: true}).click();
      await receive(to.person.suggestionText.color, "restored-template");
    } finally {
      await readerContext.close();
      if (familyId) await database.db.delete(families).where(eq(families.id, familyId));
      await database.close();
    }
  });
}
