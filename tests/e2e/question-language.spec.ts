import {expect, test, type Page, type TestInfo} from "@playwright/test";
import {and, eq} from "drizzle-orm";
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {families, listQuestions, people} from "../../src/server/db/schema";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {answerOnBoard, askOnBoard} from "../helpers/ask-on-board";
import {openPerson} from "../helpers/open-person";
import {settle} from "../helpers/largest-text";
import {startFamily} from "../helpers/start-family";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};

async function capture(page: Page, info: TestInfo, name: string) {
  await settle(page);
  const path = info.outputPath(`${name}.png`);
  await page.screenshot({path, fullPage: await page.locator("dialog[open]").count() === 0});
  await info.attach(name, {path, contentType: "image/png"});
}

for (const locale of ["es", "en"] as const) {
  test(`questions on a list ${locale} to ${locale === "es" ? "en" : "es"}: ideas and typed words reach the owner only in their language`, async ({page, browser, baseURL}, info) => {
    test.setTimeout(180_000);
    const targetLocale = locale === "es" ? "en" : "es";
    const from = locale === "es" ? es : en;
    const to = targetLocale === "es" ? es : en;
    const database = connectDatabase((process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL)!);
    const readerContext = await browser.newContext({baseURL, viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, reducedMotion: "reduce"});
    let familyId: string | undefined;
    try {
      await page.emulateMedia({reducedMotion: "reduce"});
      familyId = await startFamily(page, {familyName: "Question language family", name: "Rosa", pin: "4268"});
      await page.getByRole("link", {name: "Not now"}).click();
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
      let sent = 0;
      async function receive(text: string, name: string, typed?: string) {
        // Home's gold card opens the family's questions at the one waiting
        await reader.goto(`/${targetLocale}`);
        const card = reader.locator('[data-home-question="list"]');
        await expect(card).toContainText(to.homeScreen.questionTitle);
        await card.getByRole("link").click();
        await expect(reader).toHaveURL(new RegExp(`/${targetLocale}/lists/questions$`));
        await expect(reader.locator("[data-answer-question]").first()).toHaveText(text);
        await expect(reader.getByText(to.questions.answerLead, {exact: true})).toBeVisible();
        // nothing on screen says who asked (the closed ask sheet lists everyone's names, so only what shows counts)
        await expect(reader.getByRole("main")).not.toContainText("Rosa", {useInnerText: true});
        if (typed) expect(await reader.content()).not.toContain(typed);
        await capture(reader, info, `${name}-reader-${targetLocale}`);
        await answerOnBoard(reader, targetLocale, `Answer ${++sent}`);
        await page.goto(`/${locale}/lists/questions`);
        const asked = page.locator("[data-question]").filter({has: page.locator("[data-question-mine]")}).first();
        await expect(asked).toContainText(`Answer ${sent}`);
        await expect(asked).toContainText(from.questions.answeredToday);
        await expect(asked).toContainText(from.questions.mine);
        await page.goto(`/${locale}/exchanges/${exchangeId}`);
        await openPerson(page);
      }
      // a question that can't be rewritten posts nothing, and the asker keeps their words
      const failing = "FAIL-TRANSLATION, is it wool?";
      await page.getByRole("link", {name: from.draw.person.ask.replace("{name}", recipient), exact: true})
        .or(page.getByRole("link", {name: from.draw.person.askForIdeas.replace("{name}", recipient), exact: true})).first().click();
      const sheet = page.getByRole("dialog", {name: from.questions.askTitle});
      await sheet.getByLabel(from.questions.field, {exact: true}).fill(failing);
      await sheet.getByRole("button", {name: from.questions.check, exact: true}).click();
      await expect(sheet.getByText(from.questions.failTitle, {exact: true})).toBeVisible();
      await expect(sheet.getByLabel(from.questions.field, {exact: true})).toHaveValue(failing);
      await expect(sheet.getByRole("button", {name: from.questions.tryAgain, exact: true})).toBeVisible();
      await capture(page, info, `failed-check-${locale}`);
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-question]")).toHaveCount(0);
      expect((await database.db.select().from(listQuestions).where(eq(listQuestions.familyId, familyId))).length).toBe(0);
      await page.goto(`/${locale}/exchanges/${exchangeId}`);
      await openPerson(page);
      for (const key of ["size", "color", "have"] as const) {
        // an idea needs no model: each reader gets the app's own words for it
        expect(await askOnBoard(page, locale, recipient, {idea: key})).toBe(from.draw.person.suggestionText[key]);
        await receive(to.draw.person.suggestionText[key], key, from.draw.person.suggestionText[key]);
      }
      // typed words are rewritten on our server; neither reader sees what was typed
      const typed = locale === "es" ? "¿qué talla de suéter usas" : "what sweater size do you wear";
      const shown = await askOnBoard(page, locale, recipient, {idea: "size", text: typed});
      expect(shown).not.toBe(typed);
      await capture(page, info, `typed-asker-${locale}`);
      // (the browser tests' stand-in translator tags what it turns; the real model's wording is covered in unit tests)
      await receive(`${targetLocale === "es" ? "¿ES" : "EN"}: ${typed}?`, "typed");
    } finally {
      await readerContext.close();
      if (familyId) await database.db.delete(families).where(eq(families.id, familyId));
      await database.close();
    }
  });
}
