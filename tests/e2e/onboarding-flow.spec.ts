import {randomUUID} from "node:crypto";
import {expect, test, type Browser, type BrowserContextOptions, type Page} from "@playwright/test";
import {eq} from "drizzle-orm";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {issueKey} from "../../src/server/auth/access";
import {hashPin} from "../../src/server/auth/pin";
import {pinCredentials} from "../../src/server/auth/schema";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {exchanges, families, participants, people} from "../../src/server/db/schema";
import {assignments, drawRuleSnapshots} from "../../src/server/draw/schema";
import {drawSeal, sealText} from "../../src/server/draw/sealing";
import {requireIssuedKey} from "../helpers/issued-key";
import {openKey, settled, typePin} from "../helpers/pin-pad";

// A member's whole first visit is one guided flow: every step says where you are, back goes to the step before,
// the person step has one way on, and the home-screen step is part of it on your own phone, skipped when the app
// is already running from its icon. Fictional people only.
const t = en.getIn;
const phone = {viewport: {width: 402, height: 792}, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true} satisfies BrowserContextOptions;
const names = ["Paloma", "Marisol", "Tomas", "Ignacio"] as const;
type Name = (typeof names)[number];

async function family(browser: Browser, drawn: boolean, availability: "normal" | "notParticipating" | "damagedDraw" = "normal") {
  const database = connectDatabase((process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL)!);
  const familyId = randomUUID();
  const exchangeId = randomUUID();
  const ids = Object.fromEntries(names.map((name) => [name, randomUUID()])) as Record<Name, string>;
  const order = names.map((name) => ids[name]);
  const next = new Map(order.map((id, index) => [id, order[(index + 1) % order.length]]));
  const key = Buffer.from(process.env.E2E_ASSIGNMENT_ENCRYPTION_KEY!, "base64");
  const joinedAt = new Date(Date.now() - 86_400_000);
  await database.db.insert(families).values({id: familyId, name: `Rivera family ${familyId.slice(0, 4)}`});
  await database.db.insert(people).values(names.map((name) => ({familyId, id: ids[name], displayName: name,
    role: name === "Paloma" ? "organizer" as const : "member" as const})));
  await database.db.insert(pinCredentials).values({familyId, personId: ids.Paloma,
    pinHash: await hashPin(process.env.E2E_AUTH_SECRET!, "4268"), joinedAt, changedAt: joinedAt});
  await database.db.insert(exchanges).values({familyId, id: exchangeId, name: "Christmas 2026", giftDay: "2026-12-24",
    giftTime: "19:00", place: "The lake house", budgetAmount: "50", status: drawn ? "drawn" : "open", drawVersion: drawn ? 1 : 0,
    ...(drawn ? {seal: drawSeal(key, familyId, exchangeId, 1, next)} : {})});
  await database.db.insert(participants).values(order.map((personId) => ({familyId, exchangeId, personId, status: "in" as const})));
  if (drawn) {
    await database.db.insert(drawRuleSnapshots).values({familyId, exchangeId,
      roster: order.map((id) => ({id, helperId: null, householdId: null})), keepApart: []});
    await database.db.insert(assignments).values(order.map((giverId) => ({familyId, exchangeId, giverId, version: 1,
      recipientSealed: sealText(key, {familyId, exchangeId, giverId, version: 1, field: "assignment"}, next.get(giverId)!)})));
  }
  if (availability === "notParticipating") {
    await database.db.update(participants).set({status: "out"}).where(eq(participants.personId, ids.Marisol));
  } else if (availability === "damagedDraw") {
    // An opened encrypted record that recovery cannot authenticate must not promise a future draw.
    await database.db.update(participants).set({seenVersion: 1}).where(eq(participants.personId, ids.Marisol));
    await database.db.update(assignments).set({recipientSealed: Buffer.alloc(32)}).where(eq(assignments.giverId, ids.Marisol));
  }
  const origin = new URL(test.info().project.use.baseURL!).origin;
  const contexts: Awaited<ReturnType<Browser["newContext"]>>[] = [];
  return {
    /** Marisol opens her own key on a fresh phone, makes her PIN and skips Face ID. */
    async firstVisit(options: BrowserContextOptions = {}) {
      const session = await runForFamily(database.db, familyId, (tx) => createSession(tx, familyId, ids.Paloma, digest(secret()), "iphone", new Date()));
      const organizer = {familyId, personId: ids.Paloma, actingAs: ids.Paloma, sessionId: session.id, isOrganizer: true};
      const issued = requireIssuedKey(await runForFamily(database.db, familyId, (tx) =>
        issueKey(tx, organizer, ids.Marisol, "share", process.env.E2E_AUTH_SECRET!, new Date())));
      const context = await browser.newContext({...phone, ...options});
      contexts.push(context);
      const page = await context.newPage();
      const link = `${origin}/en/key/${familyId}~${issued.token}`;
      await openKey(page, link, "5281");
      await page.getByRole("link", {name: en.auth.notNow, exact: true}).click();
      await expect(page).toHaveURL(availability === "normal" ? /\/en\/welcome$/ : /\/en\/welcome\/sizes$/);
      return {page, link};
    },
    async close() {
      await Promise.allSettled(contexts.map((context) => context.close()));
      await database.db.delete(families).where(eq(families.id, familyId));
      await database.close();
    },
  };
}

async function scrolls(page: Page) {
  return page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight + 1);
}

test("with names drawn: the reveal first, then one way on, and back goes to the step before", async ({browser}) => {
  const f = await family(browser, true);
  try {
    const {page, link} = await f.firstVisit();
    await expect(page.getByText("Step 2 of 5")).toBeVisible();
    // nothing else asks for attention before the reveal, and nothing waits under the gift
    await expect(page.getByRole("link", {name: t.person.next})).toHaveCount(0);
    expect(await scrolls(page)).toBe(false);
    await page.getByRole("button", {name: en.draw.person.revealTap, exact: true}).click();
    const next = page.getByRole("link", {name: t.person.next, exact: true});
    await expect(next).toBeVisible({timeout: 15_000});
    await expect(page.locator("[data-reveal=revealed]")).toBeAttached({timeout: 15_000});
    // one button: it continues onboarding; the person's page waits on Home
    await expect(page.getByRole("button", {name: /^See .+’s page$/})).toHaveCount(0);
    await expect(page.locator("[data-reveal-next] a, [data-reveal-next] button")).toHaveCount(1);
    await expect(page.locator("[data-actions]")).toHaveCount(0);
    await expect(page.getByRole("button", {name: en.draw.report, exact: true})).toHaveCount(0);
    expect(await scrolls(page)).toBe(false);

    // a reload keeps the name and the one way on, without the reveal again
    await page.reload();
    await expect(page.locator("[data-person-opened]")).toContainText(en.draw.person.lead);
    await expect(page.getByRole("button", {name: en.draw.person.revealTap})).toHaveCount(0);
    await next.click();
    await expect(page.getByRole("heading", {name: t.sizes.title})).toBeVisible();
    await expect(page.getByText("Step 3 of 5")).toBeVisible();
    await page.getByRole("link", {name: `${en.ui.back} ${t.steps.person}`}).click();
    await expect(page.locator("[data-person-opened]")).toBeVisible();
    await page.getByRole("link", {name: t.person.next}).click();
    await page.getByRole("link", {name: t.sizes.skip}).click();

    // the list is inviting and optional: with nothing pasted, the one button goes on
    await expect(page.getByRole("heading", {name: t.add.title})).toBeVisible();
    await expect(page.locator('button[type="submit"]')).toHaveCount(0);
    await page.getByRole("link", {name: t.add.nextHomeScreen, exact: true}).click();

    await expect(page.getByRole("heading", {name: t.homeStep.title})).toBeVisible();
    await expect(page.getByText("Step 5 of 5")).toBeVisible();
    await page.getByRole("link", {name: `${en.ui.back} ${t.steps.list}`}).click();
    await expect(page.getByRole("heading", {name: t.add.title})).toBeVisible();
    await page.getByRole("link", {name: t.add.nextHomeScreen, exact: true}).click();
    await page.getByRole("link", {name: t.sizes.skip}).click();
    await expect(page.getByRole("heading", {name: "ALL SET!"})).toBeVisible();
    await expect(page.getByText(t.done.homeScreenLater)).toBeVisible();
    await expect(page.getByText(en.lists.givingTo.replace("{name}", "Tomas"))).toBeVisible();

    // the key opened again on this phone leads Home, where everything waits
    await page.goto(link);
    await page.getByRole("link", {name: t.keyAgain.home, exact: true}).click();
    await expect(page.locator("[data-pass]")).toBeVisible();
  } finally {
    await f.close();
  }
});

test("before the draw: the person step says the person comes later and how they will hear", async ({browser}) => {
  const f = await family(browser, false);
  try {
    const {page} = await f.firstVisit();
    await expect(page.getByRole("heading", {name: t.later.title})).toBeVisible();
    await expect(page.getByText(t.later.leadOrganizer.replace("{organizer}", "Paloma"))).toBeVisible();
    await expect(page.getByText(t.later.when)).toBeVisible();
    await expect(page.locator("[data-actions] a, [data-actions] button")).toHaveCount(1);
    await page.getByRole("link", {name: t.person.next}).click();
    await expect(page.getByRole("heading", {name: t.sizes.title})).toBeVisible();
  } finally {
    await f.close();
  }
});

test("from the home-screen icon the home-screen step goes straight on to All set", async ({browser}) => {
  const f = await family(browser, false);
  try {
    const {page} = await f.firstVisit();
    // standalone display: the app is already on the home screen
    await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (query: string) => /display-mode:\s*standalone/.test(query)
        ? {matches: true, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
          dispatchEvent: () => false} as MediaQueryList
        : real(query);
    });
    await page.goto("/en/welcome/home-screen");
    await expect(page).toHaveURL(/\/en\/welcome\/done\?home=added$/);
    await expect(page.getByText(t.done.homeScreen)).toBeVisible();
  } finally {
    await f.close();
  }
});

test("opened inside another app's browser, the guide says to open it in Safari first, with a link to copy", async ({browser}, info) => {
  const f = await family(browser, false);
  try {
    const {page} = await f.firstVisit({
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 400.0",
    });
    await page.goto("/en/welcome/home-screen");
    await expect(page.getByRole("heading", {name: en.homeScreenGuide.inAppTitleSafari})).toBeVisible();
    await expect(page.getByRole("button", {name: en.homeScreenGuide.copy})).toBeVisible();
    await settled(page);
    await page.screenshot({path: info.outputPath("in-app-open-in-safari.png"), fullPage: true});
    if (browser.browserType().name() === "chromium") {
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.getByRole("button", {name: en.homeScreenGuide.copy, exact: true}).click();
      await expect(page.getByText(en.homeScreenGuide.copiedSafari, {exact: true})).toBeVisible();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      expect(copied).toMatch(/^https:\/\/localhost:\d+\/en\/sign-in\?family=[0-9a-f-]+$/);
      const safari = await browser.newContext(phone);
      try {
        const signIn = await safari.newPage();
        await signIn.goto(copied);
        await expect(signIn.getByRole("link", {name: "Marisol", exact: true})).toBeVisible();
        await settled(signIn);
        await signIn.screenshot({path: info.outputPath("copied-family-sign-in.png"), fullPage: true});
        await signIn.getByRole("link", {name: "Marisol", exact: true}).click();
        await expect(signIn.getByRole("heading", {name: t.enter.title, exact: true})).toBeVisible();
        await typePin(signIn, "5281");
        await expect(signIn).toHaveURL(/\/en$/);
      } finally { await safari.close(); }
    }
  } finally {
    await f.close();
  }
});

for (const availability of ["notParticipating", "damagedDraw"] as const) {
  test(`${availability}: skip the unavailable person without a back loop or a future-person promise`, async ({browser}, info) => {
    const f = await family(browser, true, availability);
    try {
      const {page} = await f.firstVisit();
      await expect(page.getByRole("heading", {name: t.sizes.title, exact: true})).toBeVisible();
      await expect(page.getByRole("link", {name: `${en.ui.back} ${t.steps.person}`, exact: true})).toHaveCount(0);
      await expect(page.locator("[data-edge-swipe]")).toHaveCount(0);
      await page.mouse.move(5, 220);
      await page.mouse.down();
      await page.mouse.move(180, 220, {steps: 12});
      await page.mouse.up();
      await expect(page).toHaveURL(/\/welcome\/sizes$/);
      await settled(page);
      await page.screenshot({path: info.outputPath(`${availability}-sizes.png`), fullPage: true});
      await page.getByRole("link", {name: t.sizes.skip, exact: true}).click();
      await page.getByRole("link", {name: t.add.nextHomeScreen, exact: true}).click();
      await page.getByRole("link", {name: t.sizes.skip, exact: true}).click();
      await expect(page.getByRole("heading", {name: "ALL SET!"})).toBeVisible();
      await expect(page.getByText(t.later.title, {exact: true})).toHaveCount(0);
      await settled(page);
      await page.screenshot({path: info.outputPath(`${availability}-done.png`), fullPage: true});
    } finally { await f.close(); }
  });
}

test("typed wishlist input keeps Add primary and saves the item through onboarding", async ({browser}, info) => {
  const f = await family(browser, false);
  try {
    const {page} = await f.firstVisit();
    await page.getByRole("link", {name: t.person.next, exact: true}).click();
    await page.getByRole("link", {name: t.sizes.skip, exact: true}).click();
    for (const invalid of ["https://", "not a link", "ftp://example.com/socks"]) {
      await page.getByLabel(t.paste.field, {exact: true}).fill(invalid);
      await expect(page.locator('button[type="submit"]')).toBeDisabled();
      await expect(page.getByRole("link", {name: t.add.nextHomeScreen, exact: true})).toHaveCount(0);
      await expect(page.getByRole("link", {name: t.add.later, exact: true})).toBeVisible();
    }
    await page.getByLabel(t.paste.field, {exact: true}).fill("");
    await page.getByRole("button", {name: t.paste.yourself, exact: true}).click();
    await page.getByLabel(t.add.what, {exact: true}).fill("Wool socks");
    await expect(page.getByRole("link", {name: t.add.nextHomeScreen, exact: true})).toHaveCount(0);
    await expect(page.getByRole("link", {name: t.add.later, exact: true})).toBeVisible();
    await page.screenshot({path: info.outputPath("words-add-primary.png"), fullPage: true});
    await page.getByRole("button", {name: t.add.add, exact: true}).click();
    await expect(page.getByRole("heading", {name: t.homeStep.title, exact: true})).toBeVisible();
    await page.getByRole("link", {name: t.sizes.skip, exact: true}).click();
    await expect(page.getByText("1 thing on your list", {exact: true})).toBeVisible();
    await page.getByRole("link", {name: t.done.home, exact: true}).click();
    await page.getByRole("link", {name: en.ui.tabs.list, exact: true}).click();
    await expect(page.getByText("Wool socks", {exact: true})).toBeVisible();
    await page.reload();
    await expect(page.getByText("Wool socks", {exact: true})).toBeVisible();
    await page.screenshot({path: info.outputPath("wishlist-item-persisted.png"), fullPage: true});
  } finally { await f.close(); }
});

test("the home-screen guide plays, pauses, changes phone, and stays available after onboarding", async ({browser, browserName}, info) => {
  test.setTimeout(browserName === "webkit" ? 120_000 : 60_000);
  const f = await family(browser, false);
  try {
    const {page} = await f.firstVisit({
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 Version/26.1 Mobile/15E148 Safari/604.1",
      recordVideo: {dir: info.outputPath("video"), size: phone.viewport},
    });
    await page.getByRole("link", {name: t.person.next, exact: true}).click();
    await page.getByRole("link", {name: t.sizes.skip, exact: true}).click();
    await page.getByRole("button", {name: t.paste.yourself, exact: true}).click();
    await page.getByLabel(t.add.what, {exact: true}).fill("Warm slippers");
    await page.getByRole("button", {name: t.add.add, exact: true}).click();
    const guide = en.homeScreenGuide;
    const demo = page.getByRole("img", {name: guide.demoIphone, exact: true});
    await expect(demo).toBeVisible();
    const initial = await demo.getAttribute("data-scene");
    await page.screenshot({path: info.outputPath("iphone-guide-playing.png"), fullPage: true});
    await expect(demo).not.toHaveAttribute("data-scene", initial!, {timeout: 6000});
    await page.getByRole("button", {name: guide.pause, exact: true}).click();
    const paused = await demo.getAttribute("data-scene");
    await page.waitForTimeout(3000);
    await expect(demo).toHaveAttribute("data-scene", paused!);
    for (const step of [1, 2, 3]) {
      await page.getByRole("button", {name: guide.showStep.replace("{step}", String(step)), exact: true}).click();
      await expect(page.getByRole("list", {name: guide.steps}).locator('[aria-current="step"]')).toHaveText(guide[`iphoneStep${step}` as "iphoneStep1"]);
      await settled(page);
      await page.screenshot({path: info.outputPath(`iphone-step-${step}.png`), fullPage: true});
    }
    await page.getByRole("button", {name: guide.haveAndroid, exact: true}).click();
    await expect(page.getByRole("img", {name: guide.demoAndroid, exact: true})).toBeVisible();
    await page.getByRole("button", {name: guide.showStep.replace("{step}", "2"), exact: true}).click();
    await settled(page);
    await page.screenshot({path: info.outputPath("android-step-2.png"), fullPage: true});
    await page.getByRole("button", {name: guide.play, exact: true}).click();
    await page.getByRole("button", {name: t.homeStep.added, exact: true}).click();
    await expect(page.getByText(t.done.homeScreen, {exact: true})).toBeVisible();
    await expect(page.getByText(t.later.title, {exact: true})).toBeVisible();
    await settled(page);
    await page.screenshot({path: info.outputPath("waiting-member-all-set.png"), fullPage: true});
    await page.getByRole("link", {name: t.done.home, exact: true}).click();
    await expect(page).toHaveURL(/\/en$/);
    // "I added it" counts: Home's "Finish setting up" card has its home-screen row ticked, and asks for the rest
    const setup = page.locator("[data-setup]");
    await expect(setup.getByRole("heading", {name: en.homeScreen.setupTitle, exact: true})).toBeVisible();
    await expect(setup.locator('[data-row="home"][data-done]')).toBeVisible();
    for (const route of ["/en/account", "/en/notifications"]) {
      await page.goto(route);
      await page.getByRole("button", {name: en.notify.install.prompt, exact: true}).click();
      await expect(page.getByRole("dialog", {name: guide.iphoneTitle, exact: true})).toBeVisible();
      await expect(page.getByRole("img", {name: guide.demoIphone, exact: true})).toBeVisible();
      await settled(page);
      await page.screenshot({path: info.outputPath(`shared-guide-${route.split("/").pop()}.png`), fullPage: true});
      await page.getByRole("button", {name: guide.notNow, exact: true}).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  } finally { await f.close(); }
});

for (const language of ["en", "es"] as const) {
  test(`extra sizes return to the guided flow and reach the home-screen step in ${language}`, async ({browser}, info) => {
    const f = await family(browser, false);
    const words = language === "en" ? en : es;
    try {
      const {page} = await f.firstVisit({viewport: {width: 320, height: 568}, reducedMotion: "reduce"});
      await page.goto(`/${language}/welcome/sizes`);
      for (const label of [words.getIn.sizes.more, words.getIn.sizes.waistLength]) {
        await page.getByRole("link", {name: label, exact: true}).click();
        await expect(page).toHaveURL(new RegExp(`/${language}/welcome/sizes/more$`));
        await expect(page.getByRole("heading", {name: words.lists.profile, exact: true})).toBeVisible();
        const back = page.getByRole("link", {name: `${words.ui.back} ${words.getIn.sizes.title}`, exact: true});
        await expect(back).toBeVisible();
        if (label === words.getIn.sizes.more) {
          await page.getByRole("button", {name: words.lists.waistAndLength, exact: true}).click();
          await page.getByLabel(words.lists.size.waist, {exact: true}).fill("32");
          await page.getByLabel(words.lists.size.waist, {exact: true}).blur();
          await expect(page.getByRole("status").filter({hasText: words.lists.saved})).toBeVisible();
        } else {
          await expect(page.getByLabel(words.lists.size.waist, {exact: true})).toHaveValue("32");
        }
        await page.evaluate(() => window.scrollTo(0, 0));
        await settled(page);
        await page.screenshot({path: info.outputPath(`extra-sizes-${label === words.getIn.sizes.more ? "more" : "waist"}.png`)});
        await back.click();
        await expect(page).toHaveURL(new RegExp(`/${language}/welcome/sizes$`));
        await expect(page.getByRole("heading", {name: words.getIn.sizes.title, exact: true})).toBeVisible();
      }
      await page.getByRole("button", {name: words.getIn.sizes.next, exact: true}).click();
      await expect(page.getByRole("heading", {name: words.getIn.add.title, exact: true})).toBeVisible();
      await page.getByRole("link", {name: words.getIn.add.nextHomeScreen, exact: true}).click();
      await expect(page.getByRole("heading", {name: words.getIn.homeStep.title, exact: true})).toBeVisible();
      await settled(page);
      await page.screenshot({path: info.outputPath("home-screen-after-extra-sizes.png"), fullPage: true});
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.getByRole("button", {name: words.homeScreenGuide.pause, exact: true}).click();
      for (const step of [1, 2, 3]) {
        const button = page.getByRole("button", {name: words.homeScreenGuide.showStep.replace("{step}", String(step)), exact: true});
        await button.click();
        await expect(page.getByRole("list", {name: words.homeScreenGuide.steps}).locator('[aria-current="step"]')).toHaveCount(1);
      }
      await settled(page);
      await page.screenshot({path: info.outputPath("small-phone-guide-controls.png")});
      await page.getByRole("link", {name: words.getIn.sizes.skip, exact: true}).click();
      await expect(page.getByText(words.getIn.done.sizes, {exact: true})).toBeVisible();
      await expect(page.getByText(words.getIn.done.listLater, {exact: true})).toBeVisible();
      await page.getByRole("link", {name: words.getIn.done.home, exact: true}).click();
      await page.getByRole("link", {name: words.ui.tabs.list, exact: true}).click();
      await page.locator('a[href$="/profile"]').click();
      await expect(page).toHaveURL(new RegExp(`/${language}/lists/[^/]+/profile$`));
      await expect(page.getByLabel(words.lists.size.waist, {exact: true})).toHaveValue("32");
    } finally { await f.close(); }
  });
}
