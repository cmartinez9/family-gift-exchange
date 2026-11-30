import {randomUUID} from "node:crypto";
import {expect, test, type Browser, type BrowserContextOptions, type Page} from "@playwright/test";
import {eq} from "drizzle-orm";
import en from "../../messages/en.json" with {type: "json"};
import {issueKey} from "../../src/server/auth/access";
import {hashPin} from "../../src/server/auth/pin";
import {pinCredentials} from "../../src/server/auth/schema";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {exchanges, families, participants, people} from "../../src/server/db/schema";
import {assignments, drawRuleSnapshots} from "../../src/server/draw/schema";
import {drawSeal, sealText} from "../../src/server/draw/sealing";
import {requireIssuedKey} from "../helpers/issued-key";
import {openKey} from "../helpers/pin-pad";

// A member's whole first visit is one guided flow: every step says where you are, back goes to the step before,
// the person step has one way on, and the home-screen step is part of it on your own phone, skipped when the app
// is already running from its icon. Fictional people only.
const t = en.getIn;
const phone = {viewport: {width: 402, height: 792}, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true} satisfies BrowserContextOptions;
const names = ["Paloma", "Marisol", "Tomas", "Ignacio"] as const;
type Name = (typeof names)[number];

async function family(browser: Browser, drawn: boolean) {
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
      await expect(page).toHaveURL(/\/en\/welcome$/);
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

test("opened inside another app's browser, the guide says to open it in Safari first, with a link to copy", async ({browser}) => {
  const f = await family(browser, false);
  try {
    const {page} = await f.firstVisit({
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 400.0",
    });
    await page.goto("/en/welcome/home-screen");
    await expect(page.getByRole("heading", {name: en.homeScreenGuide.inAppTitleSafari})).toBeVisible();
    await expect(page.getByRole("button", {name: en.homeScreenGuide.copy})).toBeVisible();
  } finally {
    await f.close();
  }
});
