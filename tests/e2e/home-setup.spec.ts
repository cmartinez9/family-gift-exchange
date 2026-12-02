import {randomUUID} from "node:crypto";
import {mkdirSync, mkdtempSync, rmSync} from "node:fs";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
import {expect, test, type Page, type TestInfo} from "@playwright/test";
import {eq, sql} from "drizzle-orm";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {issueKey} from "../../src/server/auth/access";
import {hashPin} from "../../src/server/auth/pin";
import {pinCredentials, pinResetRequests, sessions} from "../../src/server/auth/schema";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {exchanges, families, items, outbox, participants, people} from "../../src/server/db/schema";
import {assignments, drawRuleSnapshots, questions} from "../../src/server/draw/schema";
import {drawSeal, sealText} from "../../src/server/draw/sealing";
import {requireIssuedKey} from "../helpers/issued-key";
import {openKey, settled, signInWithPin, signOut, typePin} from "../helpers/pin-pad";

// Only the starting family and incoming work are fixtures. All setup changes are made through the HTTPS app.
async function family() {
  const database = connectDatabase((process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL)!);
  const familyId = randomUUID(), exchangeId = randomUUID();
  const [marisol, rosa, tomas] = [randomUUID(), randomUUID(), randomUUID()];
  await database.db.insert(families).values({id: familyId, name: "Rivera setup family"});
  await database.db.insert(people).values([
    {familyId, id: marisol, displayName: "Marisol", role: "organizer"},
    {familyId, id: rosa, displayName: "Rosa"},
    {familyId, id: tomas, displayName: "Tomas"},
  ]);
  const pinHash = await hashPin(process.env.E2E_AUTH_SECRET!, "4268");
  await database.db.insert(pinCredentials).values([marisol, tomas].map(personId => ({familyId, personId, pinHash})));
  await database.db.insert(exchanges).values({familyId, id: exchangeId, name: "Christmas 2026", status: "open",
    giftDay: "2026-12-24", place: "The lake house", budgetAmount: "50"});
  await database.db.insert(participants).values([marisol, rosa, tomas].map(personId => ({familyId, exchangeId, personId, status: "in" as const})));
  const organizerSession = await runForFamily(database.db, familyId, tx => createSession(tx, familyId, marisol, digest(secret()), "iphone", new Date()));
  const organizer = {familyId, personId: marisol, actingAs: marisol, sessionId: organizerSession.id, isOrganizer: true};
  return {database, familyId, exchangeId, marisol, rosa, tomas, organizer,
    async close() {
      await database.db.delete(families).where(eq(families.id, familyId));
      await database.close();
    },
  };
}

async function capture(page: Page, info: TestInfo, label: string) {
  await settled(page);
  await expect.poll(() => page.locator("img").evaluateAll(images => images
    .filter(image => image.getBoundingClientRect().height > 0)
    .every(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0))).toBe(true);
  await page.screenshot({path: info.outputPath(`${label}.png`), fullPage: true, animations: "disabled"});
  const layout = await page.evaluate(() => ({
    width: window.innerWidth,
    // Check the changed card and sheet, without expanding this test into unrelated page headings.
    overflow: [...document.querySelectorAll("[data-setup], [data-setup] *, dialog[open], dialog[open] *")].flatMap(element => {
      const bounds = element.getBoundingClientRect();
      return bounds.right > window.innerWidth + 1 ? [{tag: element.tagName, text: element.textContent?.slice(0, 100), right: bounds.right}] : [];
    }),
  }));
  if (layout.overflow.length) await writeFile(info.outputPath(`${label}-overflow.json`), JSON.stringify(layout, null, 2));
  expect(layout.overflow).toEqual([]);
}

for (const locale of ["en", "es"] as const) {
  test(`setup journey: skipped onboarding becomes one card, completion persists, and You keeps the guide in ${locale}`, async ({page}, info) => {
    test.setTimeout(100_000);
    const f = await family();
    const words = locale === "en" ? en : es;
    const {homeScreen: home, homeScreenGuide: guide, getIn, lists} = words;
    await page.setViewportSize(locale === "es" ? {width: 320, height: 568} : {width: 390, height: 844});
    try {
      const issued = requireIssuedKey(await runForFamily(f.database.db, f.familyId, tx =>
        issueKey(tx, f.organizer, f.rosa, "share", process.env.E2E_AUTH_SECRET!, new Date())));
      await openKey(page, `/${locale}/key/${f.familyId}~${issued.token}`, "5281", locale);
      await page.getByRole("link", {name: words.auth.notNow, exact: true}).click();
      await page.getByRole("link", {name: getIn.person.next, exact: true}).click();
      await page.getByRole("link", {name: getIn.sizes.skip, exact: true}).click();
      await page.getByRole("link", {name: getIn.add.nextHomeScreen, exact: true}).click();
      await page.getByRole("link", {name: getIn.sizes.skip, exact: true}).click();
      await expect(page.getByText(getIn.done.homeScreenLater, {exact: true})).toBeVisible();
      await capture(page, info, `${locale}-all-set-later-from-home`);
      await page.getByRole("link", {name: getIn.done.home, exact: true}).click();
      const setup = page.locator("[data-setup]");
      await expect(setup.getByRole("heading", {name: home.setupTitle, exact: true})).toBeVisible();
      await expect(page.locator('[data-tone="next"]')).toHaveCount(1);
      for (const title of [home.setupList, home.setupSizes, home.setupHome, home.setupHomeLead]) {
        await expect(setup.getByText(title, {exact: true})).toBeVisible();
      }
      await expect(page.getByRole("button", {name: home.setupHide, exact: true})).toHaveCount(0);
      await expect(setup.locator('[data-done]')).toHaveCount(0);
      await capture(page, info, `${locale}-empty-list-no-cross`);

      // Even the later Home screen row is usable. Not now must not complete it.
      await setup.getByRole("button", {name: new RegExp(home.setupHomeLead)}).click();
      await page.getByRole("dialog").getByRole("button", {name: guide.notNow, exact: true}).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.reload();
      await expect(setup.locator('[data-row="home"][data-done]')).toHaveCount(0);
      await setup.getByRole("link", {name: home.listButton, exact: true}).click();
      await page.getByRole("link", {name: lists.enterYourself, exact: true}).click();
      await page.getByLabel(lists.title, {exact: true}).fill("Warm slippers");
      await page.getByRole("button", {name: lists.saveItem, exact: true}).click();
      await expect(page.getByRole("article", {name: "Warm slippers", exact: true})).toBeVisible();
      await page.getByRole("navigation", {name: words.ui.tabs.label}).getByRole("link", {name: words.ui.tabs.home, exact: true}).click();
      await expect(setup.locator('[data-row="list"][data-done]')).toBeVisible();
      await expect(setup.getByRole("link", {name: home.setupSizesButton, exact: true})).toBeVisible();
      await expect(page.getByRole("button", {name: home.setupHide, exact: true})).toBeVisible();
      await capture(page, info, `${locale}-first-item-ticked-sizes-next`);
      if (locale === "es") {
        await expect(page.locator('[data-toast-host] [data-show="true"]')).toHaveCount(0, {timeout: 10_000});
        await page.setViewportSize({width: 195, height: 422});
        await capture(page, info, "es-setup-at-200-percent-text-size");
        await page.setViewportSize({width: 320, height: 568});
        await page.getByRole("button", {name: home.setupHide, exact: true}).click();
        await expect(setup).toHaveCount(0);
        await expect(page.getByRole("status").filter({hasText: home.setupHidden})).toBeVisible();
        await capture(page, info, "es-hide-toast-points-to-initial");
        await page.getByRole("button", {name: words.ui.undo, exact: true}).click();
        await expect(setup).toBeVisible();
      }

      await setup.getByRole("link", {name: home.setupSizesButton, exact: true}).click();
      const saving = page.waitForResponse(response => response.request().method() === "POST");
      if (locale === "en") await page.getByRole("group", {name: lists.size.tops}).getByText("M", {exact: true}).click();
      else await page.getByRole("switch", {name: lists.noClothes, exact: true}).click();
      expect((await saving).ok()).toBe(true);
      await page.goto(`/${locale}`);
      await expect(setup.locator('[data-row="sizes"][data-done]')).toBeVisible();
      await expect(setup.getByRole("button", {name: home.setupHomeButton, exact: true})).toBeVisible();
      await capture(page, info, `${locale}-list-and-sizes-done`);
      await setup.getByRole("button", {name: home.setupHomeButton, exact: true}).click();
      await page.getByRole("dialog").getByRole("button", {name: guide.added, exact: true}).click();
      await expect(page.getByRole("heading", {name: guide.openTitle, exact: true})).toBeVisible();
      await expect(page.getByText(guide.openLead, {exact: true})).toBeVisible();
      await capture(page, info, `${locale}-now-open-the-gift`);
      await page.getByRole("button", {name: guide.gotIt, exact: true}).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(setup).toHaveCount(0);
      await page.reload();
      await expect(setup).toHaveCount(0);
      const [state] = await f.database.db.select({added: people.homeScreenAddedAt, closed: people.setupClosedAt})
        .from(people).where(eq(people.id, f.rosa));
      expect(state.added).not.toBeNull();
      expect(state.closed).not.toBeNull();
      await writeFile(info.outputPath(`${locale}-persisted-completion.json`), JSON.stringify(state, null, 2));

      // Finishing is permanent even if the list later becomes empty.
      await page.getByRole("navigation", {name: words.ui.tabs.label}).getByRole("link", {name: words.ui.tabs.list, exact: true}).click();
      await page.getByRole("link", {name: lists.editNamedItem.replace("{title}", "Warm slippers"), exact: true}).click();
      await page.getByRole("dialog", {name: lists.editItem, exact: true}).getByRole("button", {name: lists.deleteItem, exact: true}).click();
      await expect(page.getByRole("article", {name: "Warm slippers", exact: true})).toHaveCount(0);
      await page.reload();
      await expect(page.getByRole("heading", {name: lists.emptyTitle, exact: true})).toBeVisible();
      await page.waitForLoadState("networkidle");
      await page.getByRole("navigation", {name: words.ui.tabs.label}).getByRole("link", {name: words.ui.tabs.home, exact: true}).click();
      await expect(setup).toHaveCount(0);
      await capture(page, info, `${locale}-completed-card-stays-away`);
      await page.goto(`/${locale}/account`);
      await page.getByRole("button", {name: words.notify.install.prompt, exact: true}).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await expect(page.getByRole("button", {name: guide.added, exact: true})).toBeVisible();
      await capture(page, info, `${locale}-guide-still-on-you`);
    } finally { await f.close(); }
  });
}

test("setup priority: organizers see PIN resets, questions and unsent keys before setup, then setup before notices", async ({page}, info) => {
  test.setTimeout(90_000);
  const f = await family();
  try {
    const key = Buffer.from(process.env.E2E_ASSIGNMENT_ENCRYPTION_KEY!, "base64");
    const order = [f.marisol, f.rosa, f.tomas];
    const next = new Map(order.map((id, i) => [id, order[(i + 1) % order.length]]));
    await f.database.db.update(exchanges).set({status: "drawn", drawVersion: 1,
      seal: drawSeal(key, f.familyId, f.exchangeId, 1, next)}).where(eq(exchanges.id, f.exchangeId));
    await f.database.db.update(participants).set({seenVersion: 1}).where(eq(participants.exchangeId, f.exchangeId));
    await f.database.db.insert(drawRuleSnapshots).values({familyId: f.familyId, exchangeId: f.exchangeId,
      roster: order.map(id => ({id, helperId: null, householdId: null})), keepApart: []});
    await f.database.db.insert(assignments).values(order.map(giverId => ({familyId: f.familyId, exchangeId: f.exchangeId, giverId, version: 1,
      recipientSealed: sealText(key, {familyId: f.familyId, exchangeId: f.exchangeId, giverId, version: 1, field: "assignment"}, next.get(giverId)!)})));
    const questionId = randomUUID();
    const binding = {familyId: f.familyId, exchangeId: f.exchangeId, giverId: f.tomas, version: 1, questionId};
    await f.database.db.insert(questions).values({familyId: f.familyId, exchangeId: f.exchangeId, askerId: f.tomas, drawVersion: 1, id: questionId,
      recipientSealed: sealText(key, {...binding, field: "question-recipient"}, f.marisol),
      text: sealText(key, {...binding, field: "question-text"}, "What color?").toString("base64")});
    await f.database.db.insert(pinResetRequests).values({familyId: f.familyId, personId: f.tomas, deviceKind: "iphone"});
    await f.database.db.insert(outbox).values({familyId: f.familyId, personId: f.marisol, channel: "push", template: "budget-changed", language: "en", status: "captured"});
    await signInWithPin(page, f.familyId, "Marisol", "4268");
    await expect(page.getByRole("link", {name: "Send Tomas a new key", exact: true})).toBeVisible();
    await expect(page.locator("[data-setup]")).toHaveCount(0);
    await capture(page, info, "organizer-pin-reset-first");
    await f.database.db.update(pinResetRequests).set({answeredAt: new Date()}).where(eq(pinResetRequests.familyId, f.familyId));
    await page.reload();
    await expect(page.getByRole("heading", {name: en.homeScreen.questionTitle, exact: true})).toBeVisible();
    await expect(page.locator("[data-setup]")).toHaveCount(0);
    await capture(page, info, "organizer-question-before-setup");
    await f.database.db.delete(questions).where(eq(questions.id, questionId));
    await page.reload();
    await expect(page.getByRole("link", {name: en.homeScreen.keysButton, exact: true})).toBeVisible();
    await expect(page.locator("[data-setup]")).toHaveCount(0);
    await capture(page, info, "organizer-unsent-keys-before-setup");
    // The organizer sends the last person's key through the real app.
    await page.getByRole("link", {name: en.homeScreen.keysButton, exact: true}).click();
    const rosa = page.getByRole("listitem").filter({has: page.getByRole("heading", {name: "Rosa", exact: true})});
    await rosa.getByRole("button", {name: en.auth.prepareKey, exact: true}).click();
    await rosa.getByRole("button", {name: en.auth.markSent, exact: true}).click();
    await expect(rosa.getByText(en.auth.feedback.sent, {exact: true})).toBeVisible();
    await page.goto("/en");
    await expect(page.getByRole("heading", {name: en.homeScreen.setupTitle, exact: true})).toBeVisible();
    await expect(page.locator('[data-tone="next"]')).toHaveCount(1);
    await expect(page.getByRole("link", {name: new RegExp(en.homeScreen.tapToRead)})).toHaveCount(0);
    await capture(page, info, "organizer-setup-ahead-of-unread-notice");
    // A first list item permits Hide. Putting setup away lets the existing notice take its usual rank.
    await f.database.db.insert(items).values({familyId: f.familyId, ownerId: f.marisol, kind: "note", title: "Tea tin"});
    await page.reload();
    await page.getByRole("button", {name: en.homeScreen.setupHide, exact: true}).click();
    await expect(page.getByRole("link", {name: new RegExp(en.homeScreen.tapToRead)})).toBeVisible();
    await capture(page, info, "organizer-notice-after-setup-hidden");
    await page.reload();
    await expect(page.locator("[data-setup]")).toHaveCount(0);
    const [hidden] = await f.database.db.select({closed: people.setupClosedAt}).from(people).where(eq(people.id, f.marisol));
    expect(hidden.closed).not.toBeNull();
    await writeFile(info.outputPath("hidden-setup-persists.json"), JSON.stringify(hidden, null, 2));
  } finally { await f.close(); }
});

for (const locale of ["en", "es"] as const) {
  test(`setup save retry: onboarding and Home preserve unfinished work after a real server failure in ${locale}`, async ({page}, info) => {
    test.setTimeout(100_000);
    const f = await family();
    const words = locale === "en" ? en : es;
    const guide = words.homeScreenGuide;
    const constraint = `test_home_save_${f.familyId.replaceAll("-", "")}`;
    // A per-person constraint makes the real server write fail; no route or action is mocked.
    const block = (personId: string) => f.database.db.execute(sql.raw(
      `ALTER TABLE people ADD CONSTRAINT "${constraint}" CHECK (id <> '${personId}'::uuid OR home_screen_added_at IS NULL)`,
    ));
    const unblock = () => f.database.db.execute(sql.raw(`ALTER TABLE people DROP CONSTRAINT IF EXISTS "${constraint}"`));
    const state = async (personId: string) => {
      const [row] = await f.database.db.select({added: people.homeScreenAddedAt, closed: people.setupClosedAt})
        .from(people).where(eq(people.id, personId));
      return row;
    };
    try {
      const issued = requireIssuedKey(await runForFamily(f.database.db, f.familyId, tx =>
        issueKey(tx, f.organizer, f.rosa, "share", process.env.E2E_AUTH_SECRET!, new Date())));
      await openKey(page, `/${locale}/key/${f.familyId}~${issued.token}`, "5281", locale);
      await page.getByRole("link", {name: words.auth.notNow, exact: true}).click();
      await page.getByRole("link", {name: words.getIn.person.next, exact: true}).click();
      await page.getByRole("link", {name: words.getIn.sizes.skip, exact: true}).click();
      await page.getByRole("link", {name: words.getIn.add.nextHomeScreen, exact: true}).click();
      await block(f.rosa);
      await page.getByRole("button", {name: words.getIn.homeStep.added, exact: true}).click();
      await expect(page.getByRole("alert").filter({hasText: guide.saveFailed})).toHaveText(guide.saveFailed);
      await expect(page).toHaveURL(new RegExp(`/${locale}/welcome/home-screen$`));
      expect(await state(f.rosa)).toEqual({added: null, closed: null});
      await capture(page, info, `${locale}-onboarding-save-failed-retry-available`);
      await unblock();
      await page.getByRole("button", {name: words.getIn.homeStep.added, exact: true}).click();
      await expect(page.getByText(words.getIn.done.homeScreen, {exact: true})).toBeVisible();
      await page.getByRole("link", {name: words.getIn.done.home, exact: true}).click();
      await expect(page.locator('[data-setup] [data-row="home"][data-done]')).toBeVisible();
      await page.reload();
      await expect(page.locator('[data-setup] [data-row="home"][data-done]')).toBeVisible();
      const onboarding = await state(f.rosa);
      expect(onboarding.added).not.toBeNull();
      await capture(page, info, `${locale}-onboarding-retry-saved`);

      await signOut(page, locale);
      // Start the organizer with only the home-screen row left, so false completion would hide the card.
      await f.database.db.insert(items).values({familyId: f.familyId, ownerId: f.marisol, kind: "note", title: "Tea tin"});
      await f.database.db.update(people).set({noClothes: true}).where(eq(people.id, f.marisol));
      await signInWithPin(page, f.familyId, "Marisol", "4268", locale);
      const setup = page.locator("[data-setup]");
      await setup.getByRole("button", {name: words.homeScreen.setupHomeButton, exact: true}).click();
      await block(f.marisol);
      await page.getByRole("dialog").getByRole("button", {name: guide.added, exact: true}).click();
      await expect(page.getByRole("alert").filter({hasText: guide.saveFailed})).toHaveText(guide.saveFailed);
      await expect(page.getByRole("heading", {name: guide.openTitle, exact: true})).toHaveCount(0);
      await expect(setup).toHaveCount(1);
      await expect(setup.locator('[data-row="home"][data-done]')).toHaveCount(0);
      const failedHome = await state(f.marisol);
      expect(failedHome).toEqual({added: null, closed: null});
      await capture(page, info, `${locale}-home-save-failed-card-unfinished`);
      await unblock();
      await page.getByRole("dialog").getByRole("button", {name: guide.added, exact: true}).click();
      await expect(page.getByRole("heading", {name: guide.openTitle, exact: true})).toBeVisible();
      await capture(page, info, `${locale}-home-retry-now-open-gift`);
      await page.getByRole("button", {name: guide.gotIt, exact: true}).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.reload();
      await expect(setup).toHaveCount(0);
      const home = await state(f.marisol);
      expect(home.added).not.toBeNull();
      expect(home.closed).not.toBeNull();
      await writeFile(info.outputPath(`${locale}-save-retry-state.json`), JSON.stringify({onboarding, failedHome, home}, null, 2));
    } finally {
      await unblock();
      await f.close();
    }
  });
}

test("setup helper: rows, Hide, Undo and completion stay with the person being helped", async ({page}, info) => {
  const f = await family();
  try {
    await f.database.db.update(people).set({homeScreenAddedAt: new Date()}).where(eq(people.id, f.marisol));
    await f.database.db.update(people).set({helperId: f.marisol, noClothes: true}).where(eq(people.id, f.tomas));
    await f.database.db.insert(items).values({familyId: f.familyId, ownerId: f.tomas, kind: "note", title: "Tea tin"});
    await signInWithPin(page, f.familyId, "Marisol", "4268");
    await page.getByRole("link", {name: en.homeScreen.you, exact: true}).click();
    await page.getByRole("button", {name: "Help Tomas", exact: true}).click();
    await expect(page).toHaveURL(new RegExp(`/en/(?:helping|lists/${f.tomas})$`));
    await expect(page.getByRole("region", {name: "Helping mode", exact: true})).toContainText("You're helping Tomas");
    await page.goto("/en");
    const setup = page.locator("[data-setup]");
    await expect(setup.locator('[data-row="list"][data-done]')).toBeVisible();
    await expect(setup.locator('[data-row="sizes"][data-done]')).toBeVisible();
    await expect(setup.locator('[data-row="home"][data-done]')).toHaveCount(0);
    await capture(page, info, "helper-uses-tomas-rows-not-marisol-rows");
    await setup.getByRole("button", {name: en.homeScreen.setupHide, exact: true}).click();
    await expect(setup).toHaveCount(0);
    await expect.poll(async () => {
      const [row] = await f.database.db.select({closed: people.setupClosedAt}).from(people).where(eq(people.id, f.tomas));
      return Boolean(row.closed);
    }).toBe(true);
    await page.getByRole("button", {name: en.ui.undo, exact: true}).click();
    await expect(setup).toBeVisible();
    await setup.getByRole("button", {name: en.homeScreen.setupHomeButton, exact: true}).click();
    await page.getByRole("dialog").getByRole("button", {name: en.homeScreenGuide.added, exact: true}).click();
    await expect(page.getByRole("heading", {name: en.homeScreenGuide.openTitle, exact: true})).toBeVisible();
    await page.getByRole("button", {name: en.homeScreenGuide.gotIt, exact: true}).click();
    await page.reload();
    await expect(setup).toHaveCount(0);
    const state = await f.database.db.select({id: people.id, added: people.homeScreenAddedAt, closed: people.setupClosedAt})
      .from(people).where(eq(people.familyId, f.familyId));
    expect(state.find(row => row.id === f.tomas)?.added).not.toBeNull();
    expect(state.find(row => row.id === f.tomas)?.closed).not.toBeNull();
    expect(state.find(row => row.id === f.marisol)?.closed).toBeNull();
    await writeFile(info.outputPath("helper-completion-state.json"), JSON.stringify(state, null, 2));
    await page.goto("/en/account");
    await page.getByRole("button", {name: "Done", exact: true}).click();
    await expect(page.getByRole("button", {name: "Help Tomas", exact: true})).toBeVisible();
    await expect(page.getByRole("region", {name: "Helping mode", exact: true})).toHaveCount(0);
    await page.goto("/en");
    await expect(setup.locator('[data-row="list"][data-done]')).toHaveCount(0);
    await expect(setup.locator('[data-row="sizes"][data-done]')).toHaveCount(0);
    await expect(setup.locator('[data-row="home"][data-done]')).toBeVisible();
    await expect(setup.getByRole("button", {name: en.homeScreen.setupHide, exact: true})).toHaveCount(0);
    await capture(page, info, "helper-own-unfinished-setup-stays-open");
  } finally { await f.close(); }
});

test("setup stale Undo: returning to yourself cannot reopen either profile's hidden setup", async ({page}, info) => {
  const f = await family();
  try {
    const ownClosed = new Date();
    await f.database.db.update(people).set({setupClosedAt: ownClosed}).where(eq(people.id, f.marisol));
    await f.database.db.update(people).set({helperId: f.marisol, noClothes: true}).where(eq(people.id, f.tomas));
    await f.database.db.insert(items).values({familyId: f.familyId, ownerId: f.tomas, kind: "note", title: "Tea tin"});
    await signInWithPin(page, f.familyId, "Marisol", "4268");
    await expect(page).toHaveURL(/\/en$/);
    await page.goto("/en/account");
    await page.getByRole("button", {name: "Help Tomas", exact: true}).click();
    await expect(page.getByRole("region", {name: "Helping mode", exact: true})).toBeVisible();
    await page.goto("/en");
    await page.getByRole("button", {name: en.homeScreen.setupHide, exact: true}).click();
    await expect(page.locator("[data-setup]")).toHaveCount(0);
    await expect.poll(async () => {
      const [row] = await f.database.db.select({closed: people.setupClosedAt}).from(people).where(eq(people.id, f.tomas));
      return Boolean(row.closed);
    }).toBe(true);
    await page.waitForLoadState("networkidle");
    await page.getByRole("region", {name: "Helping mode", exact: true}).getByRole("button", {name: "Done", exact: true}).click();
    await expect(page).toHaveURL(/\/en\/account$/);
    await expect(page.getByRole("button", {name: en.ui.undo, exact: true})).toBeVisible();
    await capture(page, info, "stale-undo-after-returning-to-marisol");
    const undo = page.waitForResponse(response => response.request().method() === "POST");
    await page.getByRole("button", {name: en.ui.undo, exact: true}).click();
    expect((await undo).ok()).toBe(true);
    // The refused stale action must leave both profiles' persisted choices alone.
    const state = await f.database.db.select({id: people.id, closed: people.setupClosedAt})
      .from(people).where(eq(people.familyId, f.familyId));
    expect(state.find(row => row.id === f.marisol)?.closed).toEqual(ownClosed);
    expect(state.find(row => row.id === f.tomas)?.closed).not.toBeNull();
    await capture(page, info, "stale-undo-profile-switch-refused");
    await writeFile(info.outputPath("stale-undo-state.json"), JSON.stringify(state, null, 2));
  } finally { await f.close(); }
});

for (const entry of ["sheet", "onboarding"] as const) {
  for (const boundary of ["profile-switch", "revoked-session"] as const) {
    test(`setup guide boundary: ${entry} refuses ${boundary} before advancing`, async ({page, context}, info) => {
      const f = await family();
      try {
        await f.database.db.update(people).set({helperId: f.marisol}).where(eq(people.id, f.tomas));
        await signInWithPin(page, f.familyId, "Marisol", "4268");
        await expect(page).toHaveURL(/\/en$/);
        if (entry === "sheet") {
          await page.goto("/en/account");
          await page.getByRole("button", {name: en.notify.install.prompt, exact: true}).click();
          await expect(page.getByRole("dialog")).toBeVisible();
        } else {
          await page.goto("/en/welcome/home-screen");
          await expect(page.getByRole("heading", {name: en.getIn.homeStep.title, exact: true})).toBeVisible();
        }
        if (boundary === "profile-switch") {
          const other = await context.newPage();
          await other.goto("/en/account");
          await other.getByRole("button", {name: "Help Tomas", exact: true}).click();
          await expect(other.getByRole("region", {name: "Helping mode", exact: true})).toBeVisible();
          await other.close();
        } else {
          const cookie = (await context.cookies()).find(value => value.name === "__Host-fge-session")!;
          await f.database.db.update(sessions).set({revokedAt: new Date()}).where(eq(sessions.id, cookie.value.split(".")[1]));
        }
        const before = page.url();
        const request = page.waitForResponse(response => response.request().method() === "POST");
        await page.getByRole("button", {name: entry === "sheet" ? en.homeScreenGuide.added : en.getIn.homeStep.added, exact: true}).click();
        expect((await request).ok()).toBe(true);
        await expect(page.getByRole("alert").filter({hasText: en.homeScreenGuide.saveFailed})).toBeVisible();
        expect(page.url()).toBe(before);
        await expect(page.getByRole("heading", {name: en.homeScreenGuide.openTitle, exact: true})).toHaveCount(0);
        const state = await f.database.db.select({id: people.id, added: people.homeScreenAddedAt, closed: people.setupClosedAt})
          .from(people).where(eq(people.familyId, f.familyId));
        expect(state.every(row => row.added === null && row.closed === null)).toBe(true);
        await capture(page, info, `${entry}-${boundary}-save-refused`);
        await writeFile(info.outputPath(`${entry}-${boundary}-state.json`), JSON.stringify(state, null, 2));
      } finally { await f.close(); }
    });
  }
}

test("setup standalone: a real app window remembers PIN sign-in and session refresh for later browser visits", async ({playwright, browser, browserName, baseURL}, info) => {
  test.skip(browserName !== "chromium" || process.env.E2E_APP_WINDOW !== "1", "Set E2E_APP_WINDOW=1 on a desktop to drive Chromium's real standalone app window.");
  test.setTimeout(100_000);
  const f = await family();
  const runtime = join(process.cwd(), ".test-runtime");
  mkdirSync(runtime, {recursive: true});
  const profile = mkdtempSync(join(runtime, "app-"));
  let app: Awaited<ReturnType<typeof playwright.chromium.launchPersistentContext>> | undefined;
  let tabContext: Awaited<ReturnType<typeof browser.newContext>> | undefined;
  try {
    app = await playwright.chromium.launchPersistentContext(profile, {
      headless: false, ignoreHTTPSErrors: true, baseURL,
      viewport: null, deviceScaleFactor: undefined, isMobile: false, hasTouch: false,
      args: [`--app=${baseURL}/en/sign-in?family=${f.familyId}&all=1`, "--ignore-certificate-errors", "--window-size=430,900"],
    });
    tabContext = await browser.newContext({baseURL, ignoreHTTPSErrors: true, viewport: {width: 390, height: 844}});
    const page = app.pages()[0] ?? await app.waitForEvent("page");
    await expect.poll(() => page.evaluate(() => matchMedia("(display-mode: standalone)").matches)).toBe(true);
    // No display-mode or navigator properties are replaced: this is Chromium's actual app container.
    await signInWithPin(page, f.familyId, "Tomas", "4268");
    await expect(page.locator('[data-setup] [data-row="home"][data-done]')).toBeVisible();
    await expect.poll(async () => {
      const rows = await f.database.db.select({standalone: sessions.standalone}).from(sessions).where(eq(sessions.personId, f.tomas));
      return rows.some(row => row.standalone);
    }).toBe(true);
    await capture(page, info, "standalone-sign-in-home-screen-already-done");
    const tab = await tabContext.newPage();
    await signInWithPin(tab, f.familyId, "Tomas", "4268");
    expect(await tab.evaluate(() => matchMedia("(display-mode: standalone)").matches)).toBe(false);
    await expect(tab.locator('[data-setup] [data-row="home"][data-done]')).toBeVisible();
    await capture(tab, info, "browser-remembers-previous-standalone-sign-in");

    // Keep the client layout alive while a different person signs in on the same installed app.
    const firstDocument = await page.evaluate(() => performance.timeOrigin);
    await page.getByRole("link", {name: en.homeScreen.you, exact: true}).click();
    await page.getByRole("button", {name: en.getIn.you.signOut, exact: true}).click();
    await expect(page).toHaveURL(/\/en\/sign-in$/);
    await page.getByRole("link", {name: en.getIn.back.notMe.replace("{name}", "Tomas"), exact: true}).click();
    await page.getByRole("link", {name: "Marisol", exact: true}).click();
    await typePin(page, "4268");
    await expect(page).toHaveURL(/\/en$/);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(firstDocument);
    await expect.poll(async () => {
      const rows = await f.database.db.select({standalone: sessions.standalone}).from(sessions).where(eq(sessions.personId, f.marisol));
      return rows.some(row => row.standalone);
    }).toBe(true);
    await capture(page, info, "standalone-second-person-recorded-without-reloading");
    // Reset only the fixture's remembered marker to exercise refresh independently below.
    await f.database.db.update(sessions).set({standalone: false}).where(eq(sessions.personId, f.marisol));

    // Another person has no remembered icon sign-in. Refresh their existing browser session in the app.
    await signOut(tab);
    await signInWithPin(tab, f.familyId, "Marisol", "4268");
    await expect(tab).toHaveURL(/\/en$/);
    await expect(tab.locator("[data-setup]")).toBeVisible();
    await expect(tab.locator('[data-setup] [data-row="home"][data-done]')).toHaveCount(0);
    const marisolCookie = (await tabContext.cookies()).find(cookie => cookie.name === "__Host-fge-session")!;
    const sessionId = marisolCookie.value.split(".")[1];
    await app.clearCookies();
    await app.addCookies(await tabContext.cookies());
    await page.goto("/en");
    await expect.poll(async () => {
      const [row] = await f.database.db.select({standalone: sessions.standalone}).from(sessions).where(eq(sessions.id, sessionId));
      return row.standalone;
    }).toBe(true);
    await capture(page, info, "standalone-refresh-remembers-existing-session");

    // WebAuthn runs through the real app and server with Chromium's virtual platform authenticator.
    // Signing in on the bare Home address refreshes that same URL without reloading the document.
    const cdp = await app.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", {options: {
      protocol: "ctap2", transport: "internal", hasResidentKey: true,
      hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true,
    }});
    await page.getByRole("link", {name: en.homeScreen.you, exact: true}).click();
    const faceId = page.getByRole("switch", {name: en.getIn.you.faceId, exact: true});
    await faceId.click();
    await expect(faceId).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("status").filter({hasText: /^Face ID is on for this /})).toBeVisible();
    await app.clearCookies();
    await page.goto("/en");
    const documentStarted = await page.evaluate(() => performance.timeOrigin);
    const signInUrl = page.url();
    // The installed app starts Face ID itself; the virtual authenticator answers that real request.
    await expect(page.getByRole("heading", {name: en.ui.tabs.home, exact: true})).toBeVisible();
    expect(page.url()).toBe(signInUrl);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStarted);
    const faceCookie = (await app.cookies()).find(cookie => cookie.name === "__Host-fge-session")!;
    const faceSessionId = faceCookie.value.split(".")[1];
    expect(faceSessionId).not.toBe(sessionId);
    await expect.poll(async () => {
      const [row] = await f.database.db.select({standalone: sessions.standalone}).from(sessions).where(eq(sessions.id, faceSessionId));
      return row.standalone;
    }).toBe(true);
    await capture(page, info, "standalone-same-url-face-id-records-new-session");
    const rows = await f.database.db.select({person: sessions.personId, id: sessions.id, standalone: sessions.standalone})
      .from(sessions).where(eq(sessions.familyId, f.familyId));
    await writeFile(info.outputPath("standalone-session-state.json"), JSON.stringify({appDisplayMode: "standalone", browserDisplayMode: "browser", refreshedSessionId: sessionId,
      faceId: {sessionId: faceSessionId, sameUrl: signInUrl === page.url(), sameDocument: documentStarted === await page.evaluate(() => performance.timeOrigin)}, sessions: rows}, null, 2));
    await cdp.detach();
  } finally {
    await app?.close();
    await tabContext?.close();
    rmSync(profile, {recursive: true, force: true});
    await f.close();
  }
});
