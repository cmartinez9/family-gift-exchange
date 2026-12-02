import {randomUUID} from "node:crypto";
import {writeFileSync} from "node:fs";
import {expect, test, type Browser, type BrowserContext, type BrowserContextOptions} from "@playwright/test";
import {and, eq, sql} from "drizzle-orm";
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {aboutMe, exchanges, families, items, outbox, participants, people, sizes} from "../../src/server/db/schema";
import {pinCredentials} from "../../src/server/auth/schema";
import {hashPin} from "../../src/server/auth/pin";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {assignments, drawRuleSnapshots, practiceFamilies, questions} from "../../src/server/draw/schema";
import {drawSeal, sealText} from "../../src/server/draw/sealing";
import {listNudges} from "../../src/server/messages/schema";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {withNotificationCron} from "../helpers/notification-cron";
import {askOnBoard} from "../helpers/ask-on-board";

// A previously opened draw, including two relatives with the same display name.
async function family(browser: Browser) {
  const database = connectDatabase((process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL)!);
  const familyId = randomUUID();
  const exchangeId = randomUUID();
  const ids = {giver: randomUUID(), recipient: randomUUID(), asker: randomUUID(), namesake: randomUUID()};
  const playing = [ids.giver, ids.recipient, ids.asker, ids.namesake];
  const next = new Map(playing.map((id, index) => [id, playing[(index + 1) % playing.length]]));
  const key = Buffer.from(process.env.E2E_ASSIGNMENT_ENCRYPTION_KEY!, "base64");
  const joinedAt = new Date(Date.now() - 7 * 86_400_000);
  await database.db.insert(families).values({id: familyId, name: `Person entry ${familyId.slice(0, 4)}`});
  await database.db.insert(people).values([
    {familyId, id: ids.giver, displayName: "Beto", role: "organizer"},
    {familyId, id: ids.recipient, displayName: "Test 2", role: "member"},
    {familyId, id: ids.asker, displayName: "Rosa", role: "member"},
    {familyId, id: ids.namesake, displayName: "Test 2", role: "member"},
  ]);
  const pinHash = await hashPin(process.env.E2E_AUTH_SECRET!, "4268");
  await database.db.insert(pinCredentials).values(playing.map((personId) => ({familyId, personId, pinHash, joinedAt, changedAt: joinedAt})));
  await database.db.insert(exchanges).values({familyId, id: exchangeId, name: "Christmas 2026", giftDay: "2026-12-24",
    giftTime: "19:00", place: "Ana's house", budgetAmount: "50", status: "drawn", drawVersion: 1,
    seal: drawSeal(key, familyId, exchangeId, 1, next)});
  await database.db.insert(participants).values(playing.map((personId) => ({familyId, exchangeId, personId, status: "in" as const, seenVersion: 1})));
  await database.db.insert(drawRuleSnapshots).values({familyId, exchangeId,
    roster: playing.map((id) => ({id, helperId: null, householdId: null})), keepApart: []});
  await database.db.insert(assignments).values(playing.map((giverId) => ({familyId, exchangeId, giverId, version: 1,
    recipientSealed: sealText(key, {familyId, exchangeId, giverId, version: 1, field: "assignment"}, next.get(giverId)!)})));
  await database.db.insert(sizes).values({familyId, personId: ids.recipient, kind: "other", value: "Ring size 7"});
  await database.db.insert(aboutMe).values({familyId, personId: ids.recipient, likes: "Warm winter colors"});
  await database.db.insert(items).values([
    {familyId, ownerId: ids.recipient, kind: "note", title: "Blue winter scarf"},
    {familyId, ownerId: ids.namesake, kind: "note", title: "Namesake's different gift"},
  ]);
  const contexts: BrowserContext[] = [];
  const origin = new URL(test.info().project.use.baseURL!).origin;
  return {database, familyId, exchangeId, ids,
    async page(personId = ids.giver, options: BrowserContextOptions = {}) {
      const token = secret();
      const session = await runForFamily(database.db, familyId, (tx) => createSession(tx, familyId, personId, digest(token), "iphone", new Date()));
      const context = await browser.newContext({viewport: {width: 375, height: 667}, isMobile: true, hasTouch: true,
        ignoreHTTPSErrors: true, reducedMotion: "reduce", ...options});
      contexts.push(context);
      await context.addCookies([
        {name: "__Host-fge-session", value: session.cookie, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
        {name: "__Host-fge-family", value: familyId, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
        {name: "__Host-fge-device", value: token, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
      ]);
      return context.newPage();
    },
    async incoming() {
      const id = randomUUID();
      const giverId = ids.namesake;
      const binding = {familyId, exchangeId, giverId, questionId: id, version: 1};
      await database.db.insert(questions).values({familyId, exchangeId, id, askerId: giverId, drawVersion: 1,
        recipientSealed: sealText(key, {...binding, field: "question-recipient"}, ids.giver),
        text: sealText(key, {...binding, field: "question-text"}, "Would you like mittens?").toString("base64")});
    },
    async close() {
      await Promise.allSettled(contexts.map((context) => context.close()));
      const practice = await database.db.select().from(practiceFamilies).where(eq(practiceFamilies.familyId, familyId));
      await database.db.delete(families).where(eq(families.id, familyId));
      for (const row of practice) await database.db.delete(families).where(eq(families.id, row.practiceFamilyId));
      await database.close();
    }};
}

for (const language of ["en", "es"] as const) {
  const t = language === "en" ? en : es;
  test(`seen person stays consistent through Home, Family, reload, answers and anonymous questions in ${language}`, async ({browser}, info) => {
    const f = await family(browser);
    try {
      await f.incoming();
      const page = await f.page();
      const path = `/${language}/exchanges/${f.exchangeId}`;
      async function person() {
        await expect(page.getByRole("heading", {level: 1})).toContainText("Test 2");
        await expect(page.getByRole("button", {name: t.draw.reveal, exact: true})).toHaveCount(0);
        await expect(page.locator("[data-person-about]")).toContainText("Ring size 7");
        await expect(page.locator("[data-person-about]")).not.toContainText(t.lists.noSizes);
        await expect(page.getByText("Blue winter scarf", {exact: true})).toBeVisible();
        await expect(page.getByText("Namesake's different gift", {exact: true})).toHaveCount(0);
        await expect(page.getByRole("link", {name: t.draw.person.ask.replace("{name}", "Test 2"), exact: true})).toBeVisible();
        // the ground turns pine with the move onto the page
        await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe("rgb(19, 92, 62)");
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      }
      await page.goto(path);
      await person();
      await page.screenshot({path: info.outputPath("direct-person.png")});
      await page.reload();
      await person();
      for (const entry of [`/${language}`, `/${language}/lists`]) {
        await page.goto(entry);
        await expect(page.locator("[data-pass]")).toHaveAttribute("href", path);
        await page.locator("[data-pass]").click();
        await expect(page).toHaveURL(new RegExp(`${path}$`));
        await person();
      }
      const wishlist = page.getByRole("link", {name: t.draw.viewWishlist.replace("{name}", "Test 2"), exact: true});
      await expect(wishlist).toHaveAttribute("href", `/${language}/lists/${f.ids.recipient}`);
      await wishlist.click();
      await expect(page.getByRole("article", {name: "Blue winter scarf"})).toBeVisible();
      await expect(page.getByRole("article", {name: "Namesake's different gift"})).toHaveCount(0);
      await page.goto(path + "?answer=1");
      await page.getByLabel(t.draw.answerLabel, {exact: true}).fill("Yes, warm mittens please.");
      await page.getByRole("button", {name: t.draw.answerButton, exact: true}).click();
      await expect(page.getByText(t.draw.answered, {exact: true})).toBeVisible();
      await page.getByRole("link", {name: t.draw.person.done, exact: true}).click();
      await person();
      // asking opens the family's questions with Test 2 picked; the question is posted for everyone, asker unseen
      await askOnBoard(page, language, "Test 2", {text: "Would you like a blue winter scarf?"});
      await expect(page.locator("[data-question]").filter({hasText: "Would you like a blue winter scarf"})).toContainText(t.questions.mine);
      const recipient = await f.page(f.ids.recipient);
      await recipient.goto(`/${language}/lists/questions`);
      await expect(recipient.locator("[data-answer-question]").first()).toContainText("Would you like a blue winter scarf");
      // nothing on screen names the asker (the closed ask sheet lists everyone, so only what shows counts)
      await expect(recipient.getByRole("main")).not.toContainText("Beto", {useInnerText: true});
      await recipient.screenshot({path: info.outputPath("recipient-received-anonymous-question.png"), fullPage: true});
    } finally { await f.close(); }
  });

  test(`returning to a now-empty person keeps extra sizes and queues only one daily private nudge in ${language}`, async ({browser}, info) => {
    const f = await family(browser);
    try {
      const page = await f.page();
      const path = `/${language}/exchanges/${f.exchangeId}`;
      await page.goto(path);
      await expect(page.getByText("Blue winter scarf", {exact: true})).toBeVisible();
      expect(await f.database.db.select().from(listNudges).where(eq(listNudges.familyId, f.familyId))).toHaveLength(0);
      const waiting = await withNotificationCron(page.request, async (cron) => {
        await f.database.db.delete(items).where(and(eq(items.familyId, f.familyId), eq(items.ownerId, f.ids.recipient)));
        await page.goto(`/${language}`);
        await page.locator("[data-pass]").click();
        await expect(page.getByRole("heading", {name: t.draw.person.emptyTitle.replace("{name}", "Test 2"), exact: true})).toBeVisible();
        await expect(page.getByRole("link", {name: t.draw.person.askForIdeas.replace("{name}", "Test 2"), exact: true})).toBeVisible();
        await expect(page.getByRole("link", {name: t.draw.viewWishlist.replace("{name}", "Test 2"), exact: true})).toHaveCount(0);
        await expect(page.locator("[data-person-about]")).toContainText("Ring size 7");
        const pending = await f.database.db.select().from(listNudges).where(eq(listNudges.familyId, f.familyId));
        expect(pending).toMatchObject([{personId: f.ids.recipient, kind: "viewed"}]);
        expect(pending).toHaveLength(1);
        expect((await cron()).status()).toBe(204);
        await page.reload();
        expect((await cron()).status()).toBe(204);
        return pending;
      });
      await page.screenshot({path: info.outputPath("empty-person.png"), fullPage: true});
      const notices = await f.database.db.select().from(outbox).where(eq(outbox.familyId, f.familyId));
      const nudges = notices.filter(({template}) => ["list-nudge", "list-sizes-nudge", "sizes-nudge"].includes(template));
      expect(nudges).toHaveLength(1);
      expect(nudges[0]).toMatchObject({personId: f.ids.recipient, requesterName: null});
      writeFileSync(info.outputPath("nudge-delivery.json"), JSON.stringify({waiting, nudges: nudges.map(({personId, template, requesterName, dedupeKey}) => ({personId, template, requesterName, dedupeKey}))}, null, 2));
      await page.getByRole("link", {name: t.draw.person.askForIdeas.replace("{name}", "Test 2"), exact: true}).click();
      await expect(page.getByRole("dialog")).toBeVisible();
    } finally { await f.close(); }
  });

  test(`a temporary wishlist read failure recovers on focus without another reveal in ${language}`, async ({browser}, info) => {
    const f = await family(browser);
    const fault = `person_read_${f.familyId.replaceAll("-", "")}`;
    const restore = async () => {
      await f.database.db.execute(sql.raw(`DROP POLICY IF EXISTS ${fault} ON public.sizes`));
      await f.database.db.execute(sql.raw(`DROP FUNCTION IF EXISTS public.${fault}()`));
    };
    try {
      const page = await f.page();
      // Fail only this family's real read; other parallel browser fixtures keep their access.
      await f.database.db.execute(sql.raw(`CREATE FUNCTION public.${fault}() RETURNS boolean LANGUAGE plpgsql AS $$
        BEGIN
          IF current_setting('app.family_id', true) = '${f.familyId}' THEN
            RAISE EXCEPTION 'Temporary sizes read failure';
          END IF;
          RETURN true;
        END $$`));
      await f.database.db.execute(sql.raw(`CREATE POLICY ${fault} ON public.sizes AS RESTRICTIVE
        FOR SELECT TO fge_app USING (public.${fault}())`));
      await page.goto(`/${language}/exchanges/${f.exchangeId}`);
      await expect(page.getByRole("button", {name: t.draw.reveal, exact: true})).toBeVisible();
      await expect(page.getByRole("heading", {level: 1})).not.toContainText("Test 2");
      await page.screenshot({path: info.outputPath("read-failure-hidden-fallback.png"), fullPage: true});
      await restore();
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(page.getByRole("heading", {level: 1})).toContainText("Test 2");
      await expect(page.getByRole("button", {name: t.draw.reveal, exact: true})).toHaveCount(0);
      await expect(page.getByRole("link", {name: t.draw.person.ask.replace("{name}", "Test 2"), exact: true})).toBeVisible();
      await page.screenshot({path: info.outputPath("focus-recovered-person.png"), fullPage: true});
    } finally {
      await restore();
      await f.close();
    }
  });
}

test("a focus refresh during the first reveal keeps it open until the person page is chosen", async ({browser}, info) => {
  const f = await family(browser);
  try {
    await f.database.db.update(participants).set({seenVersion: null}).where(and(
      eq(participants.familyId, f.familyId), eq(participants.personId, f.ids.giver)));
    const page = await f.page();
    await page.emulateMedia({reducedMotion: "no-preference"});
    await page.goto(`/en/exchanges/${f.exchangeId}`);
    await page.waitForLoadState("networkidle");
    const action = page.waitForResponse((response) => response.request().method() === "POST"
      && Boolean(response.request().headers()["next-action"]));
    await page.getByRole("button", {name: en.draw.person.revealTap, exact: true}).click();
    await (await action).finished();
    await expect.poll(() => page.locator("[data-reveal-name] .fge-nm").count()).toBeGreaterThan(0);
    await expect(page.locator("[data-reveal]")).toHaveAttribute("data-reveal", "watching");
    await page.bringToFront();
    const refreshed = page.waitForResponse((response) => response.request().headers()["rsc"] === "1");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await refreshed;
    await expect(page.locator("[data-reveal]")).toBeVisible();
    await expect(page.locator("[data-person-header]")).toHaveCount(0);
    const see = page.getByRole("button", {name: en.draw.person.seePage.replace("{name}", "Test 2"), exact: true});
    await expect(see).toBeVisible({timeout: 15_000});
    await expect(page.locator("[data-reveal-next]")).not.toHaveAttribute("inert");
    await page.screenshot({path: info.outputPath("reveal-completes-after-focus-refresh.png")});
    await see.click();
    await expect(page.getByRole("heading", {level: 1})).toContainText("Test 2");
  } finally { await f.close(); }
});

for (const language of ["en", "es"] as const) {
  for (const viewport of [{width: 375, height: 667}, {width: 430, height: 932}]) {
    test(`practice banner leaves a one-screen reveal at ${viewport.width}x${viewport.height} in ${language}`, async ({browser}, info) => {
      const f = await family(browser);
      const t = language === "en" ? en : es;
      try {
        const page = await f.page();
        await page.setViewportSize(viewport);
        await page.goto(`/${language}/exchanges/practice`);
        await page.getByRole("button", {name: t.draw.practiceStart, exact: true}).click();
        await page.getByRole("button", {name: t.draw.drawNames, exact: true}).click();
        await expect(page.getByRole("heading", {name: t.draw.practicePairs, exact: true})).toBeVisible();
        await page.locator('a[href*="/exchanges/practice?as="]').first().click();
        await page.waitForURL((url) => url.searchParams.has("as"));
        await expect(page.locator("[data-mode-banner]")).toHaveCount(1);
        async function fits(controlName: string) {
          expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
          await expect.poll(() => page.getByRole("button", {name: controlName, exact: true}).evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
            return rect.top >= 0 && rect.bottom <= innerHeight && Boolean(hit && element.contains(hit));
          })).toBe(true);
        }
        await expect(page.getByRole("button", {name: t.draw.person.revealTap, exact: true})).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await fits(t.draw.person.revealTap);
        await page.screenshot({path: info.outputPath("practice-before.png")});
        await page.getByRole("button", {name: t.draw.person.revealTap, exact: true}).click();
        const see = page.getByRole("button", {name: new RegExp(`^${t.draw.person.seePage.replace("{name}", ".+")}$`)});
        await expect(page.locator("[data-reveal-next]")).not.toHaveAttribute("inert");
        await expect(page.locator("[data-reveal-next]")).toHaveCSS("opacity", "1");
        await fits((await see.textContent())!.trim());
        await page.screenshot({path: info.outputPath("practice-after.png")});
      } finally { await f.close(); }
    });
  }
}

// The reported flow, in desktop Safari's responsive mode at an iPhone Pro size (a desktop browser, so a page that
// scrolls shows a scroll bar): TEST 2 has nothing on their list yet and the giver opens them for the first time.
// The reveal is one screen before and after opening, and the pine page it settles into is the very page Home's
// pass, Family's pass and a reload open: same words, the same "We'll also nudge them", and a way to ask.
for (const language of ["en", "es"] as const) {
  test(`the page right after the reveal is the one Home, Family and a reload open at an iPhone Pro size in ${language}`, async ({browser}, info) => {
    const t = language === "en" ? en : es;
    const PINE = "rgb(19, 92, 62)";
    const f = await family(browser);
    try {
      await f.database.db.delete(items).where(and(eq(items.familyId, f.familyId), eq(items.ownerId, f.ids.recipient)));
      await f.database.db.update(participants).set({seenVersion: null}).where(and(
        eq(participants.familyId, f.familyId), eq(participants.personId, f.ids.giver)));
      const page = await f.page(f.ids.giver, {viewport: {width: 393, height: 852}, isMobile: false, hasTouch: false});
      const path = `/${language}/exchanges/${f.exchangeId}`;
      const screen = () => page.evaluate(() => ({
        scrolls: document.documentElement.scrollHeight > innerHeight || document.body.scrollHeight > innerHeight,
        html: getComputedStyle(document.documentElement).backgroundColor,
        body: getComputedStyle(document.body).backgroundColor,
      }));
      const details = page.getByRole("region", {name: t.draw.detailsTitle, exact: true});

      await page.goto(path);
      const tap = page.getByRole("button", {name: t.draw.person.revealTap, exact: true});
      await expect(tap).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      expect((await screen()).scrolls, "the unopened reveal is one screen").toBe(false);
      await expect(details, "exchange details wait on the person's page").toHaveCount(0);
      await page.screenshot({path: info.outputPath(`1-reveal-before-${language}.png`)});

      await tap.click();
      const see = page.getByRole("button", {name: t.draw.person.seePage.replace("{name}", "Test 2"), exact: true});
      await expect(page.locator("[data-reveal-next]")).not.toHaveAttribute("inert");
      await expect(page.locator("main")).toHaveAttribute("data-ground", "pine");
      await expect.poll(screen, {message: "the opened reveal is one pine screen, without red around or under it"})
        .toEqual({scrolls: false, html: PINE, body: PINE});
      await expect(details).toHaveCount(0);
      await expect(see).toBeInViewport({ratio: 1});
      await page.screenshot({path: info.outputPath(`2-reveal-after-${language}.png`)});

      // the person's page, without its back row, which names wherever back goes
      async function personPage(shot: string) {
        await expect(page.getByRole("heading", {level: 1})).toContainText("Test 2");
        await expect(page.getByRole("heading", {name: t.draw.person.emptyTitle.replace("{name}", "Test 2"), exact: true})).toBeVisible();
        await expect(page.getByText(t.draw.person.emptyHintNudge, {exact: true})).toBeVisible();
        await expect(page.getByRole("link", {name: t.draw.person.askForIdeas.replace("{name}", "Test 2"), exact: true})).toBeVisible();
        // an empty list is said once: no "Nothing yet" count beside it and no wishlist link under it
        await expect(page.getByText(language === "en" ? "Nothing yet" : "Nada aún", {exact: true})).toHaveCount(0);
        await expect(page.getByRole("link", {name: t.draw.viewWishlist.replace("{name}", "Test 2"), exact: true})).toHaveCount(0);
        await expect(page.getByRole("button", {name: t.draw.reveal, exact: true})).toHaveCount(0);
        await expect(details).toBeVisible();
        // the ground turns pine with the move onto the page
        await expect.poll(async () => {
          const state = await screen();
          return {html: state.html, body: state.body};
        }, {message: "pine to the edges, scroll bar included"}).toEqual({html: PINE, body: PINE});
        await page.screenshot({path: info.outputPath(`${shot}-${language}.png`), fullPage: true});
        return page.locator("main").evaluate((main) => {
          const copy = main.cloneNode(true) as HTMLElement;
          copy.querySelectorAll("[data-back-row], [role=dialog]").forEach((node) => node.remove());
          return copy.textContent!.replace(/\s+/g, " ").trim();
        });
      }

      await see.click();
      const afterReveal = await personPage("3-person-after-reveal");
      for (const [entry, shot] of [[`/${language}`, "4-person-from-home"], [`/${language}/lists`, "5-person-from-family"]] as const) {
        await page.goto(entry);
        await expect(page.locator("[data-pass]")).toHaveAttribute("href", path);
        await page.locator("[data-pass]").click();
        await expect(page).toHaveURL(new RegExp(`${path}$`));
        expect(await personPage(shot), `${entry} opens the same person page`).toBe(afterReveal);
      }
      await page.reload();
      expect(await personPage("6-person-after-reload"), "a reload opens the same person page").toBe(afterReveal);
      await page.getByRole("link", {name: t.draw.person.askForIdeas.replace("{name}", "Test 2"), exact: true}).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      // the family's questions open with the ask sheet on screen, Test 2 picked, ready to type into
      // Test 2 is picked (a namesake shares the name, so look at the one that is checked)
      await expect(page.locator("dialog[open] input[type=radio]:checked")).toHaveCount(1);
      await expect(page.locator("dialog[open] label").filter({has: page.locator("input:checked")})).toHaveText("Test 2");
      await expect(page.getByLabel(t.questions.field, {exact: true})).toBeInViewport({ratio: 1});
      await expect(page.getByRole("button", {name: t.questions.check, exact: true})).toBeInViewport();
      await page.getByRole("dialog").evaluate((dialog) => Promise.all(dialog.getAnimations({subtree: true}).map(({finished}) => finished)));
      await page.screenshot({path: info.outputPath(`7-ask-from-home-${language}.png`)});
    } finally { await f.close(); }
  });
}
