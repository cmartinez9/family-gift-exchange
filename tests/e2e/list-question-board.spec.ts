import {randomUUID} from "node:crypto";
import {mkdir, rename, writeFile} from "node:fs/promises";
import {expect, test, type Browser, type Page, type TestInfo} from "@playwright/test";
import {and, eq, sql} from "drizzle-orm";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {pinCredentials} from "../../src/server/auth/schema";
import {hashPin} from "../../src/server/auth/pin";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {families, listQuestions, outbox, people} from "../../src/server/db/schema";
import {askOnBoard} from "../helpers/ask-on-board";

// No exchange or assignments: these lists are used for gifts throughout the year.
async function family(browser: Browser, baseURL: string) {
  const database = connectDatabase((process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL)!);
  const familyId = randomUUID();
  const ids = {Rosa: randomUUID(), Elena: randomUUID(), Tomas: randomUUID(), Beto: randomUUID()};
  await database.db.insert(families).values({id: familyId, name: "All-year questions"});
  await database.db.insert(people).values(Object.entries(ids).map(([name, id]) => ({
    familyId, id, displayName: name, role: name === "Rosa" ? "organizer" as const : "member" as const,
    language: name === "Elena" ? "es" as const : "en" as const,
  })));
  await database.db.update(people).set({helperId: ids.Rosa}).where(eq(people.id, ids.Beto));
  const pinHash = await hashPin(process.env.E2E_AUTH_SECRET!, "4268");
  await database.db.insert(pinCredentials).values([ids.Rosa, ids.Elena, ids.Tomas].map(personId => ({familyId, personId, pinHash})));
  const contexts: Awaited<ReturnType<Browser["newContext"]>>[] = [];
  return {database, familyId, ids,
    async phone(name: "Rosa" | "Elena" | "Tomas") {
      const token = secret();
      const session = await runForFamily(database.db, familyId, tx => createSession(tx, familyId, ids[name], digest(token), "iphone", new Date()));
      const context = await browser.newContext({baseURL, viewport: {width: 390, height: 844},
        isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, reducedMotion: "reduce", serviceWorkers: "block"});
      contexts.push(context);
      await context.addCookies([
        {name: "__Host-fge-session", value: session.cookie, url: baseURL, secure: true, httpOnly: true, sameSite: "Lax"},
        {name: "__Host-fge-device", value: token, url: baseURL, secure: true, httpOnly: true, sameSite: "Lax"},
      ]);
      return context.newPage();
    },
    async close() {
      await Promise.all(contexts.map(context => context.close()));
      await database.db.delete(families).where(eq(families.id, familyId));
      await database.close();
    },
  };
}

async function capture(page: Page, info: TestInfo, name: string) {
  await page.screenshot({path: info.outputPath(`${name}.png`), fullPage: true, animations: "disabled"});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

async function holdAction(page: Page) {
  const received = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  let held = false;
  await page.route("**/lists/questions**", async route => {
    if (!held && route.request().method() === "POST") {
      held = true;
      received.resolve();
      await released.promise;
    }
    await route.continue();
  });
  return {received: received.promise, release: () => released.resolve()};
}

test("all-year board: anyone can ask, a third family member sees it anonymously, and owners answer one at a time", async ({browser, baseURL}, info) => {
  const f = await family(browser, baseURL!);
  try {
    const asker = await f.phone("Rosa"), owner = await f.phone("Elena"), reader = await f.phone("Tomas");
    await asker.goto("/en/lists");
    await asker.getByRole("link").filter({hasText: en.questions.familyRow}).click();
    await expect(asker).toHaveURL(/\/en\/lists\/questions$/);
    // A slow animation must finish before the next ask reuses the same sheet, even if the toast is already visible.
    await asker.evaluate(() => {
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (keyframes, options) {
        const animation = animate.call(this, keyframes, options);
        animation.updatePlaybackRate(0.1);
        return animation;
      };
    });
    await asker.getByRole("button", {name: en.questions.ask, exact: true}).click();
    const choices = asker.getByRole("dialog", {name: en.questions.askTitle});
    await expect(choices.getByRole("radio", {name: "Rosa", exact: true})).toHaveCount(0);
    await expect(choices.getByRole("radio", {name: "Beto", exact: true})).toHaveCount(0);
    await askOnBoard(asker, "en", "Elena", {idea: "size"});
    expect(await asker.locator("dialog").evaluate(dialog => (dialog as HTMLDialogElement).open)).toBe(false);
    await askOnBoard(asker, "en", "Elena", {idea: "color"});
    await reader.goto("/en/lists/questions");
    await expect(reader.locator("[data-question]")).toHaveCount(2);
    await expect(reader.getByRole("main")).not.toContainText("Rosa", {useInnerText: true});
    await expect(reader.locator("[data-question-mine]")).toHaveCount(0);
    await capture(reader, info, "family-wide-anonymous-before-any-draw");
    await owner.goto("/es/lists/questions");
    await expect(owner.locator("[data-answer-card]")).toHaveCount(1);
    await expect(owner.locator("[data-answer-card]")).toContainText("1 de 2");
    await expect(owner.locator("[data-answer-question]")).toHaveText(es.draw.person.suggestionText.size);
    await capture(owner, info, "spanish-owner-one-of-two");
    await owner.getByLabel(es.questions.answerLabel, {exact: true}).fill("Café, negro.");
    await owner.getByRole("button", {name: es.questions.send, exact: true}).click();
    await expect(owner.getByText(es.questions.answerPosted, {exact: true})).toBeVisible();
    await reader.reload();
    await expect(reader.locator('[data-question="answered"]')).toContainText("Coffee, black");
    await capture(reader, info, "answer-shared-with-third-member");
    const notices = await f.database.db.select().from(outbox).where(eq(outbox.familyId, f.familyId));
    for (const notice of notices.filter(row => row.template === "list-question-asked")) {
      const delay = notice.deliverAfter!.getTime() - Date.now();
      expect(delay).toBeGreaterThan(4 * 60_000);
      expect(delay).toBeLessThanOrEqual(15 * 60_000);
    }
    expect(notices.filter(row => row.template === "list-question-answered").map(row => row.personId)).toEqual([f.ids.Rosa]);
    await owner.goto("/es/notifications");
    await expect(owner.getByRole("main")).not.toContainText("Alguien preguntó sobre tu lista");
    await f.database.db.update(outbox).set({deliverAfter: sql`now() - interval '1 minute'`})
      .where(and(eq(outbox.familyId, f.familyId), eq(outbox.template, "list-question-asked")));
    await owner.reload();
    await expect(owner.getByRole("heading", {name: "Alguien preguntó sobre tu lista", exact: true}).first()).toBeVisible();
    await expect(owner.getByRole("main")).not.toContainText("Rosa", {useInnerText: true});
    await capture(owner, info, "anonymous-owner-notice-visible-when-due");
    await writeFile(info.outputPath("persisted-question-notices.json"), JSON.stringify(notices.map(notice => ({
      template: notice.template, language: notice.language, createdAt: notice.createdAt, deliverAfter: notice.deliverAfter,
      recipient: notice.personId === f.ids.Elena ? "owner" : notice.personId === f.ids.Rosa ? "asker" : "other",
    })), null, 2));
  } finally { await f.close(); }
});

test("checked recipient and draft stay locked until their real server actions finish", async ({browser, baseURL}, info) => {
  const f = await family(browser, baseURL!);
  try {
    const page = await f.phone("Rosa");
    await page.goto(`/en/lists/questions?ask=${f.ids.Elena}`);
    const sheet = page.getByRole("dialog", {name: en.questions.askTitle});
    await sheet.getByRole("button", {name: en.draw.person.suggestions.size, exact: true}).click();
    const check = await holdAction(page);
    await sheet.getByRole("button", {name: en.questions.check, exact: true}).click();
    await check.received;
    await expect(sheet.getByRole("radio", {name: "Tomas", exact: true})).toBeDisabled();
    await sheet.getByRole("radio", {name: "Tomas", exact: true}).evaluate(input => (input as HTMLInputElement).click());
    await expect(sheet.getByRole("radio", {name: "Elena", exact: true})).toBeChecked();
    await capture(page, info, "recipient-locked-during-check");
    check.release();
    const preview = page.getByRole("dialog", {name: en.questions.checkTitle});
    await expect(preview).toBeVisible();
    await page.unroute("**/lists/questions**");
    const post = await holdAction(page);
    await preview.getByRole("button", {name: en.questions.post, exact: true}).click();
    await post.received;
    await expect(preview.getByRole("button", {name: en.questions.change, exact: true})).toBeDisabled();
    post.release();
    await expect(page.getByText(en.questions.posted.replace("{name}", "Elena"), {exact: true})).toBeVisible();
    expect(await f.database.db.select({ownerId: listQuestions.ownerId}).from(listQuestions).where(eq(listQuestions.familyId, f.familyId)))
      .toEqual([{ownerId: f.ids.Elena}]);
  } finally { await f.close(); }
});

test("pending answers leave Home and helper answer counts and cannot be taken back", async ({browser, baseURL}, info) => {
  const f = await family(browser, baseURL!);
  try {
    const asker = await f.phone("Tomas"), helper = await f.phone("Rosa");
    await asker.goto(`/en/lists/questions?ask=${f.ids.Beto}`);
    await askOnBoard(asker, "en", "Beto", {idea: "size"});
    await helper.goto("/en");
    await expect(helper.getByRole("link").filter({hasText: "You help Beto"})).toContainText("1 question to answer");
    await helper.goto("/en/account");
    await helper.getByRole("button", {name: "Help Beto", exact: true}).click();
    await expect(helper).toHaveURL(new RegExp(`/en/lists/${f.ids.Beto}$`));
    await helper.goto("/en");
    await expect(helper.locator('[data-home-question="list"]')).toBeVisible();
    await helper.goto("/en/lists/questions");
    await helper.getByLabel(en.questions.answerLabel, {exact: true}).fill("FAIL-TRANSLATION Coffee, black.");
    await helper.getByRole("button", {name: en.questions.send, exact: true}).click();
    await expect(helper.getByText(en.questions.answerPending, {exact: true}).first()).toBeVisible();
    await capture(helper, info, "answer-saved-waiting-for-translation");
    await helper.goto("/en");
    await expect(helper.locator('[data-home-question="list"]')).toHaveCount(0);
    await capture(helper, info, "pending-answer-not-prioritized-on-home");
    await helper.getByRole("button", {name: "Done", exact: true}).click();
    await expect(helper.getByRole("region", {name: "Helping mode"})).toHaveCount(0);
    await helper.goto("/en");
    await expect(helper.getByRole("link").filter({hasText: "You help Beto"})).not.toContainText("question to answer");
    await capture(helper, info, "helper-count-excludes-pending-answer");
    await asker.goto("/en/account/questions");
    await expect(asker.getByRole("button", {name: /Take back your question/})).toHaveCount(0);
    await capture(asker, info, "pending-answer-no-take-back");
  } finally { await f.close(); }
});

test("network recovery keeps drafts and answers while removal, Undo and take-back remain usable", async ({browser, baseURL}, info) => {
  const f = await family(browser, baseURL!);
  try {
    const asker = await f.phone("Tomas"), owner = await f.phone("Elena");
    await asker.goto(`/en/lists/questions?ask=${f.ids.Elena}`);
    const sheet = asker.getByRole("dialog", {name: en.questions.askTitle});
    await sheet.getByLabel(en.questions.field, {exact: true}).fill(en.draw.person.suggestionText.size);
    await asker.route("**/lists/questions**", route => route.request().method() === "POST" ? route.abort("failed") : route.continue());
    await sheet.getByRole("button", {name: en.questions.check, exact: true}).click();
    await expect(sheet.getByRole("alert")).toContainText(en.questions.errors.unavailable);
    await expect(sheet.getByLabel(en.questions.field, {exact: true})).toHaveValue(en.draw.person.suggestionText.size);
    await capture(asker, info, "network-failure-keeps-question");
    await asker.unroute("**/lists/questions**");
    await sheet.getByRole("button", {name: en.questions.check, exact: true}).click();
    const preview = asker.getByRole("dialog", {name: en.questions.checkTitle});
    await expect(preview).toBeVisible();
    await asker.route("**/lists/questions**", async route => {
      if (route.request().method() !== "POST") return route.continue();
      // Commit the real action, then lose only its response. Retrying must reuse the checked ticket.
      await route.fetch();
      await route.abort("failed");
    });
    await preview.getByRole("button", {name: en.questions.post, exact: true}).click();
    await expect(preview.getByRole("alert")).toContainText(en.questions.errors.unavailable);
    await expect(preview.locator("[data-question-check]")).toHaveText(en.draw.person.suggestionText.size);
    await asker.unroute("**/lists/questions**");
    await preview.getByRole("button", {name: en.questions.post, exact: true}).click();
    await expect(asker.getByText(en.questions.posted.replace("{name}", "Elena"), {exact: true})).toBeVisible();
    expect(await f.database.db.select().from(listQuestions).where(eq(listQuestions.familyId, f.familyId))).toHaveLength(1);
    expect(await f.database.db.select().from(outbox).where(and(eq(outbox.familyId, f.familyId),
      eq(outbox.template, "list-question-asked")))).toHaveLength(1);
    await owner.goto("/es/lists/questions");
    const field = owner.getByLabel(es.questions.answerLabel, {exact: true});
    await field.fill("Café, negro.");
    await owner.route("**/lists/questions**", route => route.request().method() === "POST" ? route.abort("failed") : route.continue());
    await owner.getByRole("button", {name: es.questions.send, exact: true}).click();
    await expect(owner.locator('[data-block="error"]')).toContainText(es.questions.errors.unavailable);
    await expect(field).toHaveValue("Café, negro.");
    await owner.getByRole("button", {name: es.questions.takeOff, exact: true}).click();
    await expect(owner.getByText(es.questions.errors.unavailable, {exact: true}).last()).toBeVisible();
    await expect(field).toHaveValue("Café, negro.");
    await owner.unroute("**/lists/questions**");
    await owner.getByRole("button", {name: es.questions.takeOff, exact: true}).click();
    await expect(owner.getByText(es.questions.tookOff, {exact: true})).toBeVisible();
    await owner.getByRole("button", {name: es.ui.undo, exact: true}).click();
    await expect(owner.locator("[data-answer-card]")).toBeVisible();
    await capture(owner, info, "owner-removed-and-restored-question");
    await asker.goto("/en/account/questions");
    await asker.getByRole("button", {name: /Take back your question/}).click();
    await expect(asker.getByText(en.questions.askedNone, {exact: true})).toBeVisible();
    await owner.reload();
    await expect(owner.locator("[data-answer-card]")).toHaveCount(0);
  } finally { await f.close(); }
});

// Opt in after downloading the pinned models and starting the server without FGE_TRANSLATION=fake.
test("real model: typed questions and answers reach every reader in English and Spanish", async ({browser, baseURL}, info) => {
  test.skip(process.env.E2E_REAL_TRANSLATION !== "1", "requires the pinned translation models and a server using them");
  test.setTimeout(120_000);
  const f = await family(browser, baseURL!);
  const unavailableModels = `.test-runtime/unavailable-models-${randomUUID()}`;
  let modelsUnavailable = false;
  try {
    const asker = await f.phone("Rosa"), owner = await f.phone("Elena"), reader = await f.phone("Tomas");
    await mkdir(".test-runtime", {recursive: true});
    await rename(".models", unavailableModels);
    modelsUnavailable = true;
    await asker.goto(`/en/lists/questions?ask=${f.ids.Elena}`);
    const sheet = asker.getByRole("dialog", {name: en.questions.askTitle});
    const typed = "do you prefer dark chocolate or milk chocolate";
    await sheet.getByLabel(en.questions.field, {exact: true}).fill(typed);
    await sheet.getByRole("button", {name: en.questions.check, exact: true}).click();
    await expect(sheet.getByText(en.questions.failTitle, {exact: true})).toBeVisible({timeout: 30_000});
    await expect(sheet.getByLabel(en.questions.field, {exact: true})).toHaveValue(typed);
    expect(await f.database.db.select().from(listQuestions).where(eq(listQuestions.familyId, f.familyId))).toEqual([]);
    await capture(asker, info, "real-model-unavailable-keeps-unposted-question");
    await asker.goto(`/en/lists/questions?ask=${f.ids.Elena}`);
    await askOnBoard(asker, "en", "Elena", {idea: "size"});
    await owner.goto("/es/lists/questions");
    await owner.getByLabel(es.questions.answerLabel, {exact: true}).fill("Café, negro.");
    await owner.getByRole("button", {name: es.questions.send, exact: true}).click();
    await expect(owner.getByText(es.questions.answerPending, {exact: true}).first()).toBeVisible();
    const [pendingCoffee] = await f.database.db.select().from(listQuestions).where(eq(listQuestions.familyId, f.familyId));
    await rename(unavailableModels, ".models");
    modelsUnavailable = false;
    // Opening the real board schedules its background retry; no replacement answer is submitted.
    await owner.reload();
    await expect(owner.getByText(es.questions.answerPending, {exact: true}).first()).toBeVisible();
    await reader.goto("/en/lists/questions");
    // The pinned model corrupts the color in "Café, negro."; keep it pending rather than publish its racial slur.
    await expect(reader.locator('[data-question="answered"]')).toHaveCount(0);
    await expect(reader.locator('[data-question="waiting"]')).toHaveCount(1);
    await capture(reader, info, "real-model-corrupted-answer-kept-pending");
    await asker.goto(`/en/lists/questions?ask=${f.ids.Elena}`);
    const shown = await askOnBoard(asker, "en", "Elena", {text: "do you prefer dark chocolate or milk chocolate"});
    expect(shown).toMatch(/chocolate/i);
    expect(shown).not.toMatch(/(?:EN|ES):/);
    await owner.goto("/es/lists/questions");
    await expect(owner.locator("[data-answer-question]")).toContainText(/chocolate/i);
    await expect(owner.locator("[data-answer-question]")).not.toContainText("do you prefer");
    await capture(owner, info, "real-model-spanish-question");
    const field = owner.getByLabel(es.questions.answerLabel, {exact: true});
    await field.fill("Me gusta el chocolate oscuro, sin nueces.");
    const sending = await holdAction(owner);
    await owner.getByRole("button", {name: es.questions.send, exact: true}).click();
    await sending.received;
    await expect(field).toHaveAttribute("readonly", "");
    await expect(field).toHaveValue("Me gusta el chocolate oscuro, sin nueces.");
    await capture(owner, info, "real-model-answer-readonly-while-sending");
    sending.release();
    await expect(owner.getByText(es.questions.answerPosted, {exact: true})).toBeVisible({timeout: 30_000});
    await reader.goto("/en/lists/questions");
    const translated = reader.locator('[data-question="answered"]').filter({hasText: /dark chocolate/i});
    await expect(translated).toContainText(/nuts/i);
    await expect(translated).not.toContainText("Me gusta");
    await capture(reader, info, "real-model-english-question-and-answer");
    await owner.goto(`/es/lists/questions?ask=${f.ids.Tomas}`);
    await askOnBoard(owner, "es", "Tomas", {text: "¿Prefieres café o té por la mañana?"});
    await reader.reload();
    await expect(reader.locator("[data-answer-question]")).toContainText(/coffee or tea/i);
    await capture(reader, info, "real-model-spanish-to-english-question");
    await asker.goto("/es/lists/questions");
    await expect(asker.locator('[data-question="answered"]').filter({hasText: /oscuro/i})).toHaveCount(1);
    await capture(asker, info, "real-model-reader-switches-to-spanish");
    await owner.goto("/es/lists/questions");
    const edit = owner.locator('[data-question="own"]').filter({hasText: /chocolate/i});
    await edit.getByRole("button", {name: es.questions.changeAnswer, exact: true}).click();
    await edit.getByLabel(es.questions.answerLabel, {exact: true}).fill("Prefiero el chocolate con leche.");
    await edit.getByRole("button", {name: es.questions.send, exact: true}).click();
    await expect(edit.getByLabel(es.questions.answerLabel, {exact: true})).toHaveCount(0);
    await reader.reload();
    await expect(translated.locator(".fge-well")).toContainText(/milk chocolate|chocolate with milk/i);
    await capture(reader, info, "real-model-edited-answer-shared");
    expect(await f.database.db.select().from(listQuestions).where(eq(listQuestions.id, pendingCoffee.id))).toMatchObject([{
      answerState: "translating", answerPending: pendingCoffee.answerPending, answerEn: null, answerEs: null,
    }]);
    expect(await f.database.db.select().from(outbox).where(and(eq(outbox.familyId, f.familyId),
      eq(outbox.template, "list-question-answered")))).toHaveLength(1);
  } finally {
    if (modelsUnavailable) await rename(unavailableModels, ".models");
    await f.close();
  }
});
