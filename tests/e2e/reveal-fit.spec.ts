import {mkdirSync} from "node:fs";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import {expect, test, type Browser, type BrowserContextOptions, type Page} from "@playwright/test";
import {eq} from "drizzle-orm";
import sharp from "sharp";
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {exchanges, families, participants, people} from "../../src/server/db/schema";
import {pinCredentials, sessions} from "../../src/server/auth/schema";
import {issueKey} from "../../src/server/auth/access";
import {hashPin} from "../../src/server/auth/pin";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {assignments, drawRuleSnapshots, questions} from "../../src/server/draw/schema";
import {drawSeal, sealText} from "../../src/server/draw/sealing";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {requireIssuedKey} from "../helpers/issued-key";
import {openKey, settled} from "../helpers/pin-pad";

// The first reveal on a phone's first screen: "Or tap here to open it" is there without scrolling, for anyone
// who cannot press and hold, on the smallest and largest iPhones and at the largest text size (the browser
// at 200%, so the 390px phone lays out at 195 CSS pixels). In onboarding nothing waits below the gift: once the
// name is knitted, its one button goes on to Your sizes. On the exchange page the reveal is the whole screen, before and after opening:
// it does not scroll where it fits, and once open it is pine to its edges. Home's pass then opens the same pine
// person page. Screens are saved to E2E_EVIDENCE_DIR (default test-results/reveal-fit/).
const sizes = [
  {name: "320x568", viewport: {width: 320, height: 568}},
  {name: "375x667", viewport: {width: 375, height: 667}},
  {name: "430x739", viewport: {width: 430, height: 739}},
  {name: "430x932", viewport: {width: 430, height: 932}},
  {name: "largest-text", viewport: {width: 195, height: 422}},
] as const;
const names = ["Christian", "Rosa", "Beto", "Ana"] as const;
type Name = (typeof names)[number];

async function family(browser: Browser, recipientName = "Christian", {helping = false, question = false}: {helping?: boolean; question?: boolean} = {}) {
  const database = connectDatabase((process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL)!);
  const familyId = randomUUID();
  const exchangeId = randomUUID();
  const ids = Object.fromEntries(names.map((name) => [name, randomUUID()])) as Record<Name, string>;
  const playing = [ids.Christian, ids.Rosa, ids.Beto];
  const next = new Map(playing.map((id, index) => [id, playing[(index + 1) % playing.length]]));
  const key = Buffer.from(process.env.E2E_ASSIGNMENT_ENCRYPTION_KEY!, "base64");
  const pinHash = await hashPin(process.env.E2E_AUTH_SECRET!, "4268");
  const joinedAt = new Date(Date.now() - 7 * 86_400_000);
  await database.db.insert(families).values({id: familyId, name: `Martinez family ${familyId.slice(0, 4)}`});
  await database.db.insert(people).values(names.map((name) => ({familyId, id: ids[name], displayName: name === "Christian" ? recipientName : name,
    role: name === "Christian" ? "organizer" as const : "member" as const,
    helperId: helping && name === "Beto" ? ids.Ana : null})));
  await database.db.insert(pinCredentials).values([ids.Christian, ids.Beto].map((personId) => ({familyId, personId, pinHash, joinedAt, changedAt: joinedAt})));
  await database.db.insert(exchanges).values({familyId, id: exchangeId, name: "Christmas 2026", giftDay: "2026-12-24",
    giftTime: "19:00", place: "Ana's house", budgetAmount: "50", status: "drawn", drawVersion: 1,
    seal: drawSeal(key, familyId, exchangeId, 1, next)});
  await database.db.insert(participants).values(playing.map((personId) => ({familyId, exchangeId, personId, status: "in" as const,
    seenVersion: question && personId === ids.Rosa ? 1 : null})));
  await database.db.insert(drawRuleSnapshots).values({familyId, exchangeId,
    roster: playing.map((id) => ({id, helperId: helping && id === ids.Beto ? ids.Ana : null, householdId: null})), keepApart: []});
  await database.db.insert(assignments).values(playing.map((giverId) => ({familyId, exchangeId, giverId, version: 1,
    recipientSealed: sealText(key, {familyId, exchangeId, giverId, version: 1, field: "assignment"}, next.get(giverId)!)})));
  if (question) {
    const id = randomUUID();
    const binding = {familyId, exchangeId, giverId: ids.Rosa, questionId: id, version: 1};
    await database.db.insert(questions).values({familyId, exchangeId, id, askerId: ids.Rosa, drawVersion: 1,
      recipientSealed: sealText(key, {...binding, field: "question-recipient"}, ids.Beto),
      text: sealText(key, {...binding, field: "question-text"}, "Would you like a winter scarf?").toString("base64")});
  }

  const contexts: Awaited<ReturnType<Browser["newContext"]>>[] = [];
  const origin = new URL(test.info().project.use.baseURL!).origin;
  return {familyId, exchangeId,
    async firstKey(options: BrowserContextOptions, language: "en" | "es") {
      const session = await runForFamily(database.db, familyId, (tx) => createSession(tx, familyId, ids.Christian, digest(secret()), "iphone", new Date()));
      const organizer = {familyId, personId: ids.Christian, actingAs: ids.Christian, sessionId: session.id, isOrganizer: true};
      const issued = requireIssuedKey(await runForFamily(database.db, familyId, (tx) =>
        issueKey(tx, organizer, ids.Rosa, "share", process.env.E2E_AUTH_SECRET!, new Date())));
      const context = await browser.newContext(options);
      contexts.push(context);
      const page = await context.newPage();
      await openKey(page, `${origin}/${language}/key/${familyId}~${issued.token}`, "5281", language);
      await page.getByRole("link", {name: (language === "en" ? en : es).auth.notNow, exact: true}).click();
      await expect(page).toHaveURL(new RegExp(`/${language}/welcome$`));
      return page;
    },
    async signedIn(name: Name, options: BrowserContextOptions, actingAs: Name = name) {
      const token = secret();
      const session = await runForFamily(database.db, familyId, async (tx) => {
        const session = await createSession(tx, familyId, ids[name], digest(token), "iphone", new Date());
        if (actingAs !== name) await tx.update(sessions).set({actingAs: ids[actingAs]}).where(eq(sessions.id, session.id));
        return session;
      });
      const context = await browser.newContext(options);
      contexts.push(context);
      await context.addCookies([
        {name: "__Host-fge-session", value: session.cookie, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
        {name: "__Host-fge-family", value: familyId, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
        {name: "__Host-fge-device", value: token, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
      ]);
      return context.newPage();
    },
    async close() {
      await Promise.allSettled(contexts.map((context) => context.close()));
      await runForFamily(database.db, familyId, (tx) => tx.delete(families).where(eq(families.id, familyId)));
      await database.close();
    }};
}

/** The page's ground behind and around the screen, and whether the page scrolls at all. */
async function screenState(page: Page) {
  return page.evaluate(() => ({scrolls: document.documentElement.scrollHeight > window.innerHeight,
    ground: getComputedStyle(document.documentElement).backgroundColor}));
}
const PINE = "rgb(19, 92, 62)";

async function expectRevealPainted(page: Page) {
  for (const selector of ["[data-reveal-name]", "[data-reveal-only]", "[data-reveal-band]"]) {
    const stats = await sharp(await page.locator(selector).screenshot()).stats();
    expect(stats.channels[0].max, `${selector} paints its white stitches or text over the pine`).toBeGreaterThan(240);
  }
}

/** True when the control is wholly inside the screen and is what a tap on its middle lands on. */
async function reachable(page: Page, name: string) {
  return page.getByRole("button", {name, exact: true}).evaluate((element) => {
    const box = element.getBoundingClientRect();
    const inside = box.top >= 0 && box.left >= 0 && box.bottom <= window.innerHeight && box.right <= window.innerWidth;
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return inside && Boolean(hit && element.contains(hit));
  });
}

for (const language of ["en", "es"] as const) {
  const t = language === "en" ? en : es;
  for (const size of sizes) {
    test(`the tap fallback is on the first screen at ${size.name} in ${language}`, async ({browser}) => {
      test.setTimeout(60_000);
      const f = await family(browser);
      try {
        const options = {viewport: size.viewport, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true,
          deviceScaleFactor: 2, locale: language === "en" ? "en-US" : "es-US"} satisfies BrowserContextOptions;
        const folder = join(process.env.E2E_EVIDENCE_DIR ?? join(process.cwd(), "test-results", "reveal-fit"), test.info().project.name);
        mkdirSync(folder, {recursive: true});
        for (const [where, who, path] of [
          ["welcome", "Rosa", `/${language}/welcome`],
          ["exchange", "Beto", `/${language}/exchanges/${f.exchangeId}`],
        ] as const) {
          const page = where === "welcome" ? await f.firstKey(options, language) : await f.signedIn(who, options);
          if (where !== "welcome") await page.goto(path);
          await expect(page.getByRole("heading", {name: t.draw.person.revealReady, exact: true})).toBeVisible();
          const tap = page.getByRole("button", {name: t.draw.person.revealTap, exact: true});
          await expect(tap).toBeVisible();
          await page.waitForLoadState("networkidle");
          // the screen has finished arriving: a screen still moving in does not take taps yet
          await settled(page);
          await page.screenshot({path: join(folder, `${where}-${size.name}-${language}.png`)});
          expect(await reachable(page, t.draw.person.revealTap), `${where}: the tap fallback is on screen`).toBe(true);
          expect(await page.evaluate(() => window.scrollY)).toBe(0);
          // one screen, with nothing under the gift, wherever the phone is tall enough for the revealed name and its button
          const fits = size.viewport.height >= 667;
          if (fits) expect((await screenState(page)).scrolls, "the reveal fits one screen").toBe(false);
          // in onboarding nothing waits under the gift: the reveal comes first
          if (where === "welcome") await expect(page.getByRole("link", {name: t.getIn.person.next, exact: true})).toHaveCount(0);
          if (where === "welcome" && size.name === "375x667" && language === "en") {
            // Releasing an attempted hold must leave the accessible tap fallback usable too.
            const gift = await page.getByRole("button", {name: t.draw.person.revealGift, exact: true}).boundingBox();
            expect(gift).not.toBeNull();
            await page.mouse.move(gift!.x + gift!.width / 2, gift!.y + gift!.height / 2);
            await page.mouse.down();
            await page.waitForTimeout(120);
            await page.mouse.up();
            expect(await reachable(page, t.draw.person.revealTap)).toBe(true);
          }
          const next = page.getByRole("link", {name: t.getIn.person.next, exact: true});
          const seePage = page.getByRole("button", {name: new RegExp(`^${t.draw.person.seePage.replace("{name}", ".+")}$`)});
          await tap.click();
          const see = where === "welcome" ? next : seePage;
          await expect(see).toBeVisible({timeout: 15_000});
          if (where === "welcome") {
            // one button once the name is knitted, and it goes on with onboarding, not to the person's page
            await expect(seePage).toHaveCount(0);
            await expect(page.locator("[data-reveal=revealed]")).toBeAttached({timeout: 15_000});
            await expect(page.locator("[data-reveal-next]")).toHaveCSS("opacity", "1");
            await expect(page.locator("[data-reveal-next] a, [data-reveal-next] button")).toHaveCount(1);
            await expect(page.locator("[data-actions]")).toHaveCount(0);
            if (fits) expect((await screenState(page)).scrolls, "the opened onboarding reveal fits one screen").toBe(false);
            await page.screenshot({path: join(folder, `${where}-${size.name}-${language}-open.png`)});
          }
          if (where === "exchange") {
            await expect(page.locator("[data-reveal=revealed]")).toBeAttached({timeout: 15_000});
            // the button has risen and can be pressed
            await expect(page.locator("[data-reveal-next]")).not.toHaveAttribute("inert");
            await expect(page.locator("[data-reveal-next]")).toHaveCSS("opacity", "1");
            await expect(page.locator("main")).toHaveAttribute("data-ground", "pine");
            await page.screenshot({path: join(folder, `${where}-${size.name}-${language}-open.png`)});
            await expect.poll(async () => (await screenState(page)).ground, {message: "pine to the edges once open"}).toBe(PINE);
            if (fits) {
              expect((await screenState(page)).scrolls, "the opened reveal fits one screen").toBe(false);
              expect(await page.evaluate(() => window.scrollY), "opening keeps the viewport at the top").toBe(0);
              expect(await reachable(page, (await see.textContent())!.trim())).toBe(true);
            }
            await expectRevealPainted(page);
            // Home's pass opens the same pine page, straight onto the person, with a way to ask
            await page.goto(`/${language}`);
            await page.locator("[data-pass]").click();
            await expect(page).toHaveURL(new RegExp(`/${language}/exchanges/${f.exchangeId}$`));
            await expect(page.getByRole("heading", {level: 1})).toContainText("Christian");
            await expect(page.getByRole("button", {name: t.draw.person.askForIdeas.replace("{name}", "Christian"), exact: true})).toBeVisible();
            await expect(page.getByRole("link", {name: t.draw.viewWishlist.replace("{name}", "Christian"), exact: true})).toHaveCount(0);
            await expect.poll(async () => (await screenState(page)).ground).toBe(PINE);
            await settled(page);
            await page.screenshot({path: join(folder, `${where}-${size.name}-${language}-from-home.png`)});
            await page.reload();
            await expect(page.getByRole("heading", {level: 1})).toContainText("Christian");
            await expect(page.getByRole("button", {name: t.draw.reveal, exact: true})).toHaveCount(0);
          }
        }
      } finally {
        await f.close();
      }
    });
  }

  test(`enlarged reveal controls grow with a long recipient label in ${language}`, async ({browser}) => {
    const recipient = "Christopher Alexander Martinez";
    const f = await family(browser, recipient);
    try {
      const page = await f.signedIn("Beto", {viewport: {width: 195, height: 422}, isMobile: true, hasTouch: true,
        ignoreHTTPSErrors: true, reducedMotion: "reduce"});
      await page.goto(`/${language}/exchanges/${f.exchangeId}`);
      await page.getByRole("button", {name: t.draw.person.revealTap, exact: true}).click();
      const see = page.getByRole("button", {name: t.draw.person.seePage.replace("{name}", recipient), exact: true});
      await expect(page.locator("[data-reveal-next]")).not.toHaveAttribute("inert");
      expect(await page.locator("[data-reveal]").evaluate((stage) => {
        const name = stage.querySelector("[data-reveal-name]")!.getBoundingClientRect();
        const privacy = stage.querySelector("[data-reveal-only]")!.getBoundingClientRect();
        const band = stage.querySelector("[data-reveal-band]")!.getBoundingClientRect();
        const next = stage.querySelector("[data-reveal-next]")!.getBoundingClientRect();
        return name.bottom <= band.top && privacy.bottom <= band.top && band.bottom <= next.top && next.bottom <= stage.getBoundingClientRect().bottom;
      })).toBe(true);
      await see.scrollIntoViewIfNeeded();
      expect(await reachable(page, (await see.textContent())!.trim())).toBe(true);
      await expectRevealPainted(page);
      await see.scrollIntoViewIfNeeded();
      await page.screenshot({path: test.info().outputPath("long-name-enlarged-controls.png")});
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({path: test.info().outputPath("long-name-enlarged-reveal.png")});
      await see.click();
      await expect(page.getByRole("heading", {level: 1})).toContainText(recipient);
    } finally {
      await f.close();
    }
  });

  for (const size of sizes.filter(({name}) => name === "375x667" || name === "430x932")) {
    for (const helping of [false, true]) {
      for (const question of [false, true]) {
        test(`banners fit the reveal at ${size.name} in ${language} (helping: ${helping}, question: ${question})`, async ({browser}, info) => {
          const f = await family(browser, "Christian", {helping, question});
          try {
            const page = await f.signedIn(helping ? "Ana" : "Beto", {viewport: size.viewport, isMobile: true, hasTouch: true,
              ignoreHTTPSErrors: true, reducedMotion: "reduce"}, "Beto");
            await page.goto(`/${language}/exchanges/${f.exchangeId}`);
            const tap = page.getByRole("button", {name: t.draw.person.revealTap, exact: true});
            await expect(tap).toBeVisible();
            await expect(page.locator("[data-mode-banner]")).toHaveCount(Number(helping) + Number(question));
            await page.evaluate(() => document.fonts.ready);
            expect((await screenState(page)).scrolls).toBe(false);
            expect(await reachable(page, t.draw.person.revealTap)).toBe(true);
            expect(await reachable(page, t.draw.person.revealGift)).toBe(true);
            await page.screenshot({path: info.outputPath("before-opening.png")});
            await tap.click();
            const see = page.getByRole("button", {name: t.draw.person.seePage.replace("{name}", "Christian"), exact: true});
            await expect(page.locator("[data-reveal-next]")).not.toHaveAttribute("inert");
            await expect(page.locator("[data-reveal-next]")).toHaveCSS("opacity", "1");
            expect((await screenState(page)).scrolls).toBe(false);
            expect(await page.evaluate(() => window.scrollY)).toBe(0);
            expect(await reachable(page, (await see.textContent())!.trim())).toBe(true);
            expect(await page.locator("[data-reveal]").evaluate((stage) =>
              stage.querySelector("[data-reveal-only]")!.getBoundingClientRect().bottom
                <= stage.querySelector("[data-reveal-band]")!.getBoundingClientRect().top)).toBe(true);
            await page.screenshot({path: info.outputPath("after-opening.png")});
            await expectRevealPainted(page);
          } finally {
            await f.close();
          }
        });
      }
    }
  }
}
