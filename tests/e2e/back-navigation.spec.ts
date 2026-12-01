import {mkdirSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {join} from "node:path";
import {expect, test, type BrowserContext, type Page} from "@playwright/test";
import {eq} from "drizzle-orm";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {exchanges, families, items, participants, people} from "../../src/server/db/schema";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {pinCredentials} from "../../src/server/auth/schema";
import {assignments, drawRuleSnapshots} from "../../src/server/draw/schema";
import {drawSeal, sealText} from "../../src/server/draw/sealing";
import {openPerson} from "../helpers/open-person";

// Back goes to the screen you came from and names it: your person's page opened from Home says Home, the
// same page opened from Family says Family. With nothing to go back through (a direct link, a reload),
// it names the screen's parent: Family for a list, Home for your person's page. On a phone, in English
// and Spanish. Screens are saved to E2E_EVIDENCE_DIR (default test-results/back-navigation/).
const names = ["Holly", "Cedar", "Juniper", "Maple"] as const;
type Name = (typeof names)[number];
const messages = {en, es} as const;
const shots = process.env.E2E_EVIDENCE_DIR || join("test-results", "back-navigation");

/** A drawn exchange: Cedar has opened his person, Juniper, and everyone has a list. */
async function family() {
  const database = connectDatabase((process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL)!);
  const familyId = randomUUID();
  const exchangeId = randomUUID();
  const ids = Object.fromEntries(names.map((name) => [name, randomUUID()])) as Record<Name, string>;
  const playing = names.map((name) => ids[name]);
  const next = new Map(playing.map((id, index) => [id, playing[(index + 1) % playing.length]]));
  const key = Buffer.from(process.env.E2E_ASSIGNMENT_ENCRYPTION_KEY!, "base64");
  await database.db.insert(families).values({id: familyId, name: `Evergreen ${familyId.slice(0, 4)}`});
  await database.db.insert(people).values(names.map((name) => ({familyId, id: ids[name], displayName: name,
    role: name === "Holly" ? "organizer" as const : "member" as const})));
  await database.db.insert(pinCredentials).values(playing.map((personId) => ({familyId, personId})));
  await database.db.insert(exchanges).values({familyId, id: exchangeId, name: "Christmas 2026", giftDay: "2026-12-24",
    giftTime: "19:00", place: "Maple's house", budgetAmount: "40", listDeadline: "2026-12-10", status: "drawn",
    drawVersion: 1, seal: drawSeal(key, familyId, exchangeId, 1, next)});
  await database.db.insert(participants).values(playing.map((personId) => ({familyId, exchangeId, personId, status: "in" as const,
    seenVersion: personId === ids.Cedar ? 1 : null})));
  await database.db.insert(drawRuleSnapshots).values({familyId, exchangeId,
    roster: playing.map((id) => ({id, helperId: null, householdId: null})), keepApart: []});
  await database.db.insert(assignments).values(playing.map((giverId) => ({familyId, exchangeId, giverId, version: 1,
    recipientSealed: sealText(key, {familyId, exchangeId, giverId, version: 1, field: "assignment"}, next.get(giverId)!)})));
  await database.db.insert(items).values(names.map((name, position) => ({familyId, ownerId: ids[name], kind: "note" as const,
    title: `${name}'s wool scarf`, position})));

  return {ids, exchangeId, async endExchange() {
    await database.db.update(exchanges).set({status: "closed"}).where(eq(exchanges.id, exchangeId));
  }, async addHelpedPerson() {
    await database.db.update(people).set({helperId: ids.Cedar}).where(eq(people.id, ids.Maple));
  }, async signIn(context: BrowserContext, origin: string, name: Name) {
    const token = secret();
    const session = await runForFamily(database.db, familyId, (tx) => createSession(tx, familyId, ids[name], digest(token), "iphone", new Date()));
    await context.addCookies([
      {name: "__Host-fge-session", value: session.cookie, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
      {name: "__Host-fge-family", value: familyId, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
      {name: "__Host-fge-device", value: token, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
    ]);
  }, async close() {
    await database.db.delete(families).where(eq(families.id, familyId));
    await database.close();
  }};
}

type Family = Awaited<ReturnType<typeof family>>;

function backRow(page: Page, t: (typeof messages)["en"], to: string) {
  return page.locator("[data-back-row]").getByRole("link", {name: `${t.ui.back} ${to}`, exact: true});
}

async function shoot(page: Page, name: string) {
  const folder = join(shots, test.info().project.name);
  mkdirSync(folder, {recursive: true});
  await page.evaluate(async () => {
    // The new DOM can be ready while a view transition still paints the old screen over it.
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    await Promise.all(document.getAnimations().filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
      .map((animation) => animation.finished.catch(() => {})));
    window.scrollTo({top: 0, behavior: "instant"});
  });
  await page.screenshot({path: join(folder, `${name}.png`), animations: "disabled"});
}

for (const language of ["en", "es"] as const) {
  test.describe(`back in ${language}`, () => {
    const t = messages[language];
    const path = (pathname = "") => `/${language}${pathname}`;
    const listOf = (name: string) => t.lists.namedList.replace("{name}", name);
    const home = () => page.getByRole("heading", {level: 1, name: t.ui.tabs.home, exact: true});
    const pass = () => page.getByRole("link", {name: new RegExp(t.lists.openPerson.replace("{name}", "Juniper"))});
    /** Your person's page, already opened onto Juniper. */
    async function person() {
      await expect(page.getByRole("heading", {level: 1})).toContainText(t.draw.person.lead);
      await expect(page.getByRole("heading", {level: 1})).toContainText("Juniper");
    }
    let fixture: Family;
    let page: Page;

    test.beforeEach(async ({page: phone, context, baseURL}) => {
      fixture = await family();
      await fixture.signIn(context, baseURL!, "Cedar");
      page = phone;
    });
    test.afterEach(async () => fixture.close());

    test("your person's page opened from Home goes back to Home", async () => {
      await page.goto(path());
      await expect(home()).toBeVisible();
      await pass().click();
      await person();
      const back = backRow(page, t, t.ui.tabs.home);
      await expect(back).toBeVisible();
      await shoot(page, `${language}-home-person`);
      await back.click();
      await expect(home()).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/${language}$`));
    });

    test("a list opened from Family goes back to Family", async () => {
      await page.goto(path());
      await page.getByRole("navigation", {name: t.ui.tabs.label}).getByRole("link", {name: t.ui.tabs.family}).click();
      await expect(page.getByRole("heading", {level: 1, name: t.lists.familyLists})).toBeVisible();
      await page.getByRole("link", {name: new RegExp(`^Maple`)}).click();
      await expect(page.getByRole("heading", {level: 1, name: listOf("Maple")})).toBeVisible();
      const back = backRow(page, t, t.lists.familyLists);
      await expect(back).toBeVisible();
      await shoot(page, `${language}-family-list`);
      await back.click();
      await expect(page.getByRole("heading", {level: 1, name: t.lists.familyLists})).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/${language}/lists$`));
    });

    test("each screen keeps its own way back on the way down and up", async () => {
      await page.goto(path());
      await page.getByRole("link", {name: t.homeScreen.you}).click();
      await page.getByRole("link", {name: new RegExp(`^${t.getIn.you.getting}`)}).click();
      await expect(page.getByRole("heading", {level: 1, name: t.lists.getting})).toBeVisible();
      await shoot(page, `${language}-getting-from-you`);
      // things I'm getting names its parent Home; you came from your account
      await backRow(page, t, t.getIn.you.label).click();
      await expect(backRow(page, t, t.ui.tabs.home)).toBeVisible();
      await backRow(page, t, t.ui.tabs.home).click();
      await expect(home()).toBeVisible();
    });

    test("with nothing to go back through, a list goes back to Family", async () => {
      await page.goto(path(`/lists/${fixture.ids.Maple}`));
      await expect(page.getByRole("heading", {level: 1, name: listOf("Maple")})).toBeVisible();
      await expect(backRow(page, t, t.lists.familyLists)).toBeVisible();
      await shoot(page, `${language}-direct-list`);

      // a reload forgets the way you came, like opening the link again: your person's page, opened from
      // Family, then names its own parent, Home
      await page.goto(path("/lists"));
      await pass().click();
      await person();
      await expect(backRow(page, t, t.lists.familyLists)).toBeVisible();
      await page.reload();
      const back = backRow(page, t, t.ui.tabs.home);
      await expect(back).toBeVisible();
      await back.click();
      await expect(home()).toBeVisible();
    });

    test("an edge swipe from your person's page follows Family instead of its Home fallback", async () => {
      await page.goto(path("/lists"));
      await pass().click();
      await person();
      await expect(backRow(page, t, t.lists.familyLists)).toBeVisible();
      const box = await page.locator("[data-edge-swipe]").boundingBox();
      expect(box).not.toBeNull();
      await page.mouse.move(box!.x + 5, box!.y + 220);
      await page.mouse.down();
      await page.mouse.move(box!.x + 180, box!.y + 220, {steps: 12});
      await page.mouse.up();
      await expect(page.getByRole("heading", {level: 1, name: t.lists.familyLists})).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/${language}/lists$`));
      await shoot(page, `${language}-swipe-returned-family`);
    });

    test("organizer notifications return to people and houses and revisiting You keeps its original Home route", async ({context, baseURL}) => {
      await fixture.signIn(context, baseURL!, "Holly");
      await page.goto(path());
      await page.getByRole("link", {name: t.homeScreen.you, exact: true}).click();
      await page.locator(`a[href='${path("/family")}']`).click();
      await expect(page.getByRole("heading", {level: 1, name: t.draw.season.peopleAndHouses})).toBeVisible();
      await page.locator(`a[href='${path("/notifications")}']`).click();
      await expect(backRow(page, t, t.draw.season.peopleAndHouses)).toBeVisible();
      await shoot(page, `${language}-notifications-from-family`);
      await backRow(page, t, t.draw.season.peopleAndHouses).click();
      await page.getByRole("link", {name: t.auth.openAccount, exact: true}).click();
      await expect(backRow(page, t, t.ui.tabs.home)).toBeVisible();
      await backRow(page, t, t.ui.tabs.home).click();
      await expect(home()).toBeVisible();
    });

    test("exchange rooms name the hub and roster and unwind through Exchanges to You", async ({context, baseURL}) => {
      test.slow(); // The full round trip includes screenshots and repeated page transitions.
      await fixture.signIn(context, baseURL!, "Holly");
      const hub = `/exchanges/${fixture.exchangeId}/manage`;
      await page.goto(path());
      await page.getByRole("link", {name: t.homeScreen.you, exact: true}).click();
      await page.locator(`a[href='${path("/exchanges")}']`).click();
      await page.locator(`a[href='${path(hub)}']`).click();
      await expect(backRow(page, t, t.draw.title)).toBeVisible();
      await page.locator(`a[href='${path(`${hub}/details`)}']`).click();
      await expect(backRow(page, t, "Christmas 2026")).toBeVisible();
      await backRow(page, t, "Christmas 2026").click();
      await page.locator(`a[href='${path(`${hub}/people`)}']`).click();
      await expect(backRow(page, t, "Christmas 2026")).toBeVisible();
      await page.locator(`a[href='${path("/family/group-chat")}']`).click();
      await expect(backRow(page, t, t.draw.season.whosIn)).toBeVisible();
      await shoot(page, `${language}-chat-from-roster`);
      await backRow(page, t, t.draw.season.whosIn).click();
      await backRow(page, t, "Christmas 2026").click();
      await shoot(page, `${language}-hub-from-exchanges`);
      await backRow(page, t, t.draw.title).click();
      await backRow(page, t, t.getIn.you.label).click();
      await backRow(page, t, t.ui.tabs.home).click();
      await expect(home()).toBeVisible();
    });

    test("draw and key screens preserve their names as back destinations", async ({context, baseURL}) => {
      await fixture.signIn(context, baseURL!, "Holly");
      const draw = `/exchanges/${fixture.exchangeId}/manage/draw`;
      await page.goto(path(draw));
      await page.getByRole("link", {name: t.draw.setup.nextKeys, exact: true}).click();
      await expect(backRow(page, t, t.draw.setup.sealedTitle)).toBeVisible();
      await shoot(page, `${language}-keys-from-draw`);
      await page.locator(`a[href='${path("/family/group-chat")}']`).click();
      await expect(backRow(page, t, t.auth.sendKeys)).toBeVisible();
      await shoot(page, `${language}-chat-from-keys`);
      await backRow(page, t, t.auth.sendKeys).click();
      await backRow(page, t, t.draw.setup.sealedTitle).click();
      await expect(page).toHaveURL(new RegExp(`${path(draw)}$`));
    });

    test("creating an exchange returns from Who’s in to the existing editor rather than the completed creation form", async ({context, baseURL}) => {
      await fixture.endExchange();
      await fixture.signIn(context, baseURL!, "Holly");
      await page.goto(path("/exchanges"));
      await page.getByRole("link", {name: t.draw.new, exact: true}).click();
      await expect(backRow(page, t, t.draw.setup.startTitle)).toBeVisible();
      await page.getByRole("textbox", {name: t.draw.name, exact: true}).fill("Next Christmas");
      await page.getByRole("button", {name: t.draw.setup.nextPeople, exact: true}).click();
      await expect(page.getByRole("heading", {level: 1, name: t.draw.setup.peopleTitle, exact: true})).toBeVisible();
      const back = backRow(page, t, t.draw.setup.steps.exchange);
      await expect(back).toHaveAttribute("href", new RegExp(`^/${language}/exchanges/[^/]+/manage$`));
      await shoot(page, `${language}-created-exchange-roster-back`);
      await back.click();
      await expect(page).toHaveURL(new RegExp(`/${language}/exchanges/[^/]+/manage$`));
      await expect(page.getByRole("textbox", {name: t.draw.name, exact: true})).toHaveValue("Next Christmas");
      await shoot(page, `${language}-existing-exchange-editor`);
    });

    test("manual item entry returns to Paste a link and saving does not leave a completed form in the trail", async () => {
      await page.goto(path());
      await page.getByRole("navigation", {name: t.ui.tabs.label}).getByRole("link", {name: t.ui.tabs.list, exact: true}).click();
      await page.getByRole("link", {name: t.lists.addSomething, exact: true}).click();
      await page.getByRole("link", {name: t.lists.enterYourself, exact: true}).click();
      await expect(backRow(page, t, t.lists.newLink)).toBeVisible();
      await shoot(page, `${language}-manual-from-link`);
      await backRow(page, t, t.lists.newLink).click();
      await expect(page.getByRole("heading", {level: 1, name: t.lists.newLink, exact: true})).toBeVisible();
      await page.getByRole("link", {name: t.lists.enterYourself, exact: true}).click();
      // Paste a link has a name field too: type into Write it in yourself once it has opened
      await expect(page.getByRole("heading", {level: 1, name: t.lists.newNote, exact: true})).toBeVisible();
      await page.getByLabel(t.lists.title, {exact: true}).fill("Navigation scarf");
      await page.getByRole("button", {name: t.lists.saveItem, exact: true}).click();
      await expect(page.getByRole("article", {name: "Navigation scarf", exact: true})).toBeVisible();
      await page.getByRole("link", {name: t.lists.addSomething, exact: true}).click();
      await expect(backRow(page, t, t.lists.myList)).toBeVisible();
      await backRow(page, t, t.lists.myList).click();
      await expect(page.getByRole("article", {name: "Navigation scarf", exact: true})).toBeVisible();
    });

    test("a practice person returns to the practice exchange opened from the no-active-exchange screen", async ({context, baseURL}) => {
      await fixture.endExchange();
      await fixture.signIn(context, baseURL!, "Holly");
      await page.goto(path("/exchanges"));
      await page.getByRole("link", {name: t.draw.setup.practiceFirst, exact: true}).click();
      await page.getByRole("button", {name: t.draw.practiceStart, exact: true}).click();
      await page.getByRole("button", {name: t.draw.drawNames, exact: true}).click();
      await page.locator(`a[href^='${path("/exchanges/practice")}?as=']`).first().click();
      await openPerson(page);
      await expect(backRow(page, t, t.draw.practiceTitle)).toBeVisible();
      await shoot(page, `${language}-person-from-practice`);
      await backRow(page, t, t.draw.practiceTitle).click();
      await expect(page).toHaveURL(new RegExp(`${path("/exchanges/practice")}$`));
    });

    test("changing language clears old back labels before a new trail is followed", async () => {
      const nextLanguage = language === "en" ? "es" : "en";
      const next = messages[nextLanguage];
      await page.goto(path());
      await page.getByRole("link", {name: t.homeScreen.you, exact: true}).click();
      await page.getByRole("button", {name: new RegExp(`^${t.getIn.you.language}`)}).click();
      await page.getByRole("dialog").getByRole("button", {name: t.getIn.language[nextLanguage], exact: true}).click();
      await expect(page).toHaveURL(new RegExp(`/${nextLanguage}/account$`));
      await expect(backRow(page, next, next.ui.tabs.home)).toBeVisible();
      await page.locator(`a[href='/${nextLanguage}/lists/getting']`).click();
      await expect(backRow(page, next, next.getIn.you.label)).toBeVisible();
      await shoot(page, `${language}-changed-language-trail`);
      await backRow(page, next, next.getIn.you.label).click();
      await backRow(page, next, next.ui.tabs.home).click();
      await expect(page).toHaveURL(new RegExp(`/${nextLanguage}$`));
    });

    test("leaving helping mode drops the helped person's trail", async () => {
      await fixture.endExchange();
      await fixture.addHelpedPerson();
      await page.goto(path());
      await page.getByRole("link", {name: t.homeScreen.you, exact: true}).click();
      await page.getByRole("button", {name: t.auth.helpAs.replace("{name}", "Maple"), exact: true}).click();
      await expect(page).toHaveURL(new RegExp(`${path(`/lists/${fixture.ids.Maple}`)}$`));
      await page.getByRole("link", {name: t.lists.addSomething, exact: true}).click();
      await page.getByRole("link", {name: t.lists.enterYourself, exact: true}).click();
      await expect(backRow(page, t, t.lists.newLink)).toBeVisible();
      await backRow(page, t, t.lists.newLink).click();
      await expect(page.getByRole("heading", {level: 1, name: t.lists.newLink, exact: true})).toBeVisible();
      await page.getByRole("region", {name: t.helping.label}).getByRole("button", {name: t.helping.done, exact: true}).click();
      await expect(page).toHaveURL(new RegExp(`${path("/account")}$`));
      await expect(backRow(page, t, t.ui.tabs.home)).toBeVisible();
      await expect(page.getByRole("region", {name: t.helping.label})).toHaveCount(0);
      await shoot(page, `${language}-left-helping-trail`);
      await backRow(page, t, t.ui.tabs.home).click();
      await expect(home()).toBeVisible();
    });
  });
}
