import {randomUUID} from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import {expect, test, type Browser, type BrowserContextOptions, type Page} from "@playwright/test";
import {and, eq} from "drizzle-orm";
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {exchanges, families, outbox, participants, people} from "../../src/server/db/schema";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {assignments, drawRuleSnapshots} from "../../src/server/draw/schema";
import {drawSeal, sealText} from "../../src/server/draw/sealing";
import {todayInExchangeCalendar} from "../../src/server/messages/calendar";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {openPerson} from "../helpers/open-person";
import {settled} from "../helpers/pin-pad";

// Closing a season ahead of gift day, the notice and Home that follow, the co-organizer's You, and the
// family-chat message in each language the family reads, on a 390 by 844 phone in English and Spanish.
const phone = {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true} satisfies BrowserContextOptions;
const names = ["Holly", "Rowan", "Ivy", "Aspen", "Linden"] as const;
type Name = (typeof names)[number];
// Rowan helps organize; Ivy reads Spanish; Linden sits this one out.
const languages: Record<Name, "en" | "es"> = {Holly: "en", Rowan: "en", Ivy: "es", Aspen: "en", Linden: "en"};
const exchangeName = "Snowfall 2026";

function daysFromToday(days: number) {
  const today = todayInExchangeCalendar(new Date());
  return new Date(Date.parse(today) + days * 86_400_000).toISOString().slice(0, 10);
}

async function family(browser: Browser, giftDay: string) {
  const database = connectDatabase((process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL)!);
  const familyId = randomUUID();
  const exchangeId = randomUUID();
  const ids = Object.fromEntries(names.map((name) => [name, randomUUID()])) as Record<Name, string>;
  const playing = [ids.Holly, ids.Rowan, ids.Ivy, ids.Aspen];
  const next = new Map(playing.map((id, index) => [id, playing[(index + 1) % playing.length]]));
  const key = Buffer.from(process.env.E2E_ASSIGNMENT_ENCRYPTION_KEY!, "base64");
  await database.db.insert(families).values({id: familyId, name: `Close check ${familyId.slice(0, 4)}`});
  await database.db.insert(people).values(names.map((name) => ({familyId, id: ids[name], displayName: name,
    language: languages[name], role: name === "Holly" ? "organizer" as const : name === "Rowan" ? "co_organizer" as const : "member" as const})));
  await database.db.insert(exchanges).values({familyId, id: exchangeId, name: exchangeName, giftDay, giftTime: "18:00",
    budgetAmount: "40", status: "drawn", drawVersion: 1, seal: drawSeal(key, familyId, exchangeId, 1, next)});
  await database.db.insert(participants).values([
    ...playing.map((personId) => ({familyId, exchangeId, personId, status: "in" as const})),
    {familyId, exchangeId, personId: ids.Linden, status: "out" as const},
  ]);
  await database.db.insert(drawRuleSnapshots).values({familyId, exchangeId,
    roster: playing.map((id) => ({id, helperId: null, householdId: null})), keepApart: []});
  await database.db.insert(assignments).values(playing.map((giverId) => ({familyId, exchangeId, giverId, version: 1,
    recipientSealed: sealText(key, {familyId, exchangeId, giverId, version: 1, field: "assignment"}, next.get(giverId)!)})));
  // an old, unread budget notice: what Home used to lead with after the season closed
  await database.db.insert(outbox).values({familyId, personId: ids.Aspen, channel: "push", language: "en",
    template: "budget-changed", status: "captured", createdAt: new Date(Date.now() - 86_400_000)});

  const contexts: Awaited<ReturnType<Browser["newContext"]>>[] = [];
  const origin = new URL(test.info().project.use.baseURL!).origin;
  async function signedIn(name: Name, locale: "en" | "es" = languages[name]) {
    const token = secret();
    const session = await runForFamily(database.db, familyId, (tx) => createSession(tx, familyId, ids[name], digest(token), "iphone", new Date()));
    const context = await browser.newContext({...phone, locale});
    contexts.push(context);
    await context.addCookies([
      {name: "__Host-fge-session", value: session.cookie, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
      {name: "__Host-fge-family", value: familyId, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
      {name: "__Host-fge-device", value: token, url: origin, secure: true, httpOnly: true, sameSite: "Lax"},
    ]);
    return context.newPage();
  }
  async function status() {
    const [row] = await database.db.select({status: exchanges.status}).from(exchanges).where(eq(exchanges.id, exchangeId));
    return row.status;
  }
  async function closedNotices() {
    const rows = await database.db.select({personId: outbox.personId, language: outbox.language}).from(outbox)
      .where(and(eq(outbox.familyId, familyId), eq(outbox.template, "exchange-closed")));
    const byId = new Map(names.map((name) => [ids[name], name]));
    return rows.map(({personId, language}) => ({name: byId.get(personId), language}))
      .sort((a, b) => a.name!.localeCompare(b.name!));
  }
  async function speak(name: Name, language: "en" | "es") {
    await runForFamily(database.db, familyId, (tx) => tx.update(people).set({language}).where(eq(people.id, ids[name])));
  }
  async function reschedule(giftDay: string) {
    await runForFamily(database.db, familyId, (tx) => tx.update(exchanges).set({giftDay}).where(eq(exchanges.id, exchangeId)));
  }
  return {familyId, exchangeId, ids, signedIn, status, closedNotices, speak, reschedule, async close() {
    await Promise.allSettled(contexts.map((context) => context.close()));
    await database.db.delete(families).where(eq(families.id, familyId));
    await database.close();
  }};
}

async function shot(page: Page, name: string, scope = "body") {
  await settled(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect((await new AxeBuilder({page}).include(scope).analyze()).violations).toEqual([]);
  const path = test.info().outputPath(`${name}.png`);
  await page.screenshot({path, fullPage: scope === "body"});
  await test.info().attach(name, {path, contentType: "image/png"});
}

for (const locale of ["en", "es"] as const) {
  const messages = locale === "en" ? en : es;
  const {draw, season, homeScreen} = messages;

  test(`asks before closing ahead of gift day, then tells everyone and shows Home closed (${locale})`, async ({browser}) => {
    test.setTimeout(90_000);
    const giftDay = daysFromToday(25);
    const f = await family(browser, giftDay);
    try {
      const organizer = await f.signedIn("Holly", locale);
      await organizer.goto(`/${locale}/exchanges/${f.exchangeId}/manage`);
      await organizer.getByRole("button", {name: draw.close, exact: true}).click();
      const dialog = organizer.getByRole("dialog", {name: season.closeTitle.replace("{name}", exchangeName), exact: true});
      const date = new Intl.DateTimeFormat(locale, {month: "long", day: "numeric", timeZone: "UTC"}).format(new Date(`${giftDay}T00:00:00Z`));
      await expect(dialog.getByText(season.early.replace("{date}", date), {exact: true})).toBeVisible();
      await expect(dialog.getByText(season.earlyLead, {exact: true})).toBeVisible();
      // the final confirm waits behind "Close anyway"
      await expect(dialog.getByRole("button", {name: season.closeConfirm.replace("{name}", exchangeName)})).toHaveCount(0);
      await shot(organizer, `close-early-warning-${locale}`, "dialog[open]");
      await dialog.getByRole("button", {name: season.notYet, exact: true}).click();
      await expect(dialog).toBeHidden();
      expect(await f.status()).toBe("drawn");

      await organizer.getByRole("button", {name: draw.close, exact: true}).click();
      await expect(dialog.getByText(season.early.replace("{date}", date), {exact: true})).toBeVisible();
      await dialog.getByRole("button", {name: season.closeAnyway, exact: true}).click();
      await expect(dialog.getByText(season.closeMarks, {exact: true})).toBeVisible();
      await shot(organizer, `close-early-confirm-${locale}`, "dialog[open]");
      await dialog.getByRole("button", {name: season.closeConfirm.replace("{name}", exchangeName), exact: true}).click();
      await expect(organizer.getByRole("heading", {name: season.wrapTitle, exact: true})).toBeVisible();
      expect(await f.status()).toBe("closed");
      expect(await f.closedNotices()).toEqual([
        {name: "Aspen", language: "en"}, {name: "Holly", language: "en"}, {name: "Ivy", language: "es"}, {name: "Rowan", language: "en"},
      ]);

      const member = await f.signedIn("Aspen", locale);
      await member.goto(`/${locale}`);
      const closed = member.locator("[data-season='closed']");
      await expect(closed).toContainText(season.wrapTitle);
      await expect(closed).toContainText(season.wrapLead.replace("{name}", exchangeName));
      await expect(member.getByText(en.notify.templates["budget-changed"].title, {exact: true})).toHaveCount(0);
      await expect(member.getByText(homeScreen.tapToRead, {exact: true})).toHaveCount(0);
      await shot(member, `home-closed-${locale}`);
      await closed.click();
      await expect(member.getByRole("heading", {name: season.wrapTitle, exact: true})).toBeVisible();
      await member.goto(`/${locale}/notifications`);
      await expect(member.getByText(en.notify.templates["exchange-closed"].title, {exact: true})).toBeVisible();
      await expect(member.getByText(en.notify.templates["exchange-closed"].body, {exact: true})).toBeVisible();

      const reader = await f.signedIn("Ivy", locale);
      await reader.goto(`/${locale}/notifications`);
      await expect(reader.getByText(es.notify.templates["exchange-closed"].title, {exact: true})).toBeVisible();
      await expect(reader.getByText(es.notify.templates["exchange-closed"].body, {exact: true})).toBeVisible();
      await shot(reader, `notice-closed-es-from-${locale}`);
    } finally {
      await f.close();
    }
  });

  test(`closes with one confirm on gift day (${locale})`, async ({browser}) => {
    const f = await family(browser, daysFromToday(0));
    try {
      const organizer = await f.signedIn("Holly", locale);
      await organizer.goto(`/${locale}/exchanges/${f.exchangeId}/manage`);
      await organizer.getByRole("button", {name: draw.close, exact: true}).click();
      const dialog = organizer.getByRole("dialog", {name: season.closeTitle.replace("{name}", exchangeName), exact: true});
      await expect(dialog.getByText(season.closeMarks, {exact: true})).toBeVisible();
      await expect(dialog.getByRole("button", {name: season.closeAnyway, exact: true})).toHaveCount(0);
      await shot(organizer, `gift-day-close-confirm-${locale}`, "dialog[open]");
      await dialog.getByRole("button", {name: season.closeConfirm.replace("{name}", exchangeName), exact: true}).click();
      await expect(organizer.getByRole("heading", {name: season.wrapTitle, exact: true})).toBeVisible();
      expect(await f.status()).toBe("closed");
      expect(await f.closedNotices()).toHaveLength(4);
    } finally {
      await f.close();
    }
  });

  test(`refreshes the early warning when gift day changes while the close sheet is open (${locale})`, async ({browser}) => {
    const f = await family(browser, daysFromToday(0));
    try {
      const organizer = await f.signedIn("Holly", locale);
      await organizer.goto(`/${locale}/exchanges/${f.exchangeId}/manage`);
      await organizer.getByRole("button", {name: draw.close, exact: true}).click();
      const dialog = organizer.getByRole("dialog", {name: season.closeTitle.replace("{name}", exchangeName), exact: true});
      const confirm = dialog.getByRole("button", {name: season.closeConfirm.replace("{name}", exchangeName), exact: true});
      await expect(confirm).toBeVisible();
      const giftDay = daysFromToday(25);
      await f.reschedule(giftDay);
      await confirm.click();

      const date = new Intl.DateTimeFormat(locale, {month: "long", day: "numeric", timeZone: "UTC"})
        .format(new Date(`${giftDay}T00:00:00Z`));
      await expect(dialog.getByText(season.early.replace("{date}", date), {exact: true})).toBeVisible();
      await expect(confirm).toHaveCount(0);
      expect(await f.status()).toBe("drawn");
      await shot(organizer, `stale-gift-day-refreshed-warning-${locale}`, "dialog[open]");
      await dialog.getByRole("button", {name: season.closeAnyway, exact: true}).click();
      await confirm.click();
      await expect(organizer.getByRole("heading", {name: season.wrapTitle, exact: true})).toBeVisible();
      expect(await f.status()).toBe("closed");
    } finally {
      await f.close();
    }
  });

  test(`closed Home retires an unread notice from a real anonymous question (${locale})`, async ({browser}) => {
    test.slow(); // Three devices, a reveal, and three accessibility scans share this test's budget.
    const f = await family(browser, daysFromToday(0));
    try {
      const recipient = await f.signedIn("Aspen", locale);
      // A nonempty list ensures the notice is eligible for Home's next-step card.
      await recipient.goto(`/${locale}/lists/${f.ids.Aspen}`);
      await recipient.getByRole("link", {name: messages.lists.enterYourself, exact: true}).click();
      await recipient.getByLabel(messages.lists.title, {exact: true}).fill("Winter puzzle");
      await recipient.getByRole("button", {name: messages.lists.saveItem, exact: true}).click();
      await expect(recipient.getByRole("article", {name: "Winter puzzle", exact: true})).toBeVisible();

      const asker = await f.signedIn("Ivy", locale);
      await asker.goto(`/${locale}/exchanges/${f.exchangeId}`);
      await openPerson(asker);
      await asker.getByRole("button", {name: draw.person.ask.replace("{name}", "Aspen"), exact: true}).click();
      await asker.getByLabel(draw.askLabel).fill("Would you like a winter puzzle?");
      await asker.getByRole("button", {name: draw.askButton, exact: true}).click();
      await expect(asker.getByText(draw.person.sentHint, {exact: true})).toBeVisible();
      await recipient.goto(`/${locale}`);
      await expect(recipient.getByRole("heading", {name: homeScreen.questionTitle, exact: true})).toBeVisible();
      await shot(recipient, `active-question-home-${locale}`);

      const organizer = await f.signedIn("Holly", locale);
      await organizer.goto(`/${locale}/exchanges/${f.exchangeId}/manage`);
      await organizer.getByRole("button", {name: draw.close, exact: true}).click();
      await organizer.getByRole("dialog").getByRole("button", {
        name: season.closeConfirm.replace("{name}", exchangeName), exact: true,
      }).click();
      await expect(organizer.getByRole("heading", {name: season.wrapTitle, exact: true})).toBeVisible();
      await recipient.goto(`/${locale}`);
      await expect(recipient.locator("[data-season='closed']")).toContainText(season.wrapTitle);
      await expect(recipient.getByRole("heading", {name: homeScreen.questionTitle, exact: true})).toHaveCount(0);
      await expect(recipient.getByText(en.notify.templates["question-asked"].title, {exact: true})).toHaveCount(0);
      await expect(recipient.getByText(homeScreen.tapToRead, {exact: true})).toHaveCount(0);
      await shot(recipient, `closed-question-home-${locale}`);
      await recipient.goto(`/${locale}/notifications`);
      await expect(recipient.getByText(en.notify.templates["question-asked"].title, {exact: true})).toBeVisible();
      await shot(recipient, `closed-question-preserved-inbox-${locale}`);
    } finally {
      await f.close();
    }
  });

  test(`names the co-organizer's role on You and offers the family chat message in each language (${locale})`, async ({browser}) => {
    const f = await family(browser, daysFromToday(25));
    try {
      const {getIn, auth, notify: {groupChat}} = messages;
      const co = await f.signedIn("Rowan", locale);
      await co.goto(`/${locale}/account`);
      const manage = co.getByRole("link").filter({hasText: auth.manageFamily});
      await expect(manage).toContainText(getIn.you.manageCo);
      await expect(manage).not.toContainText(getIn.you.manage);
      await shot(co, `you-co-organizer-${locale}`);
      const organizer = await f.signedIn("Holly", locale);
      await organizer.goto(`/${locale}/account`);
      await expect(organizer.getByRole("link").filter({hasText: auth.manageFamily})).toContainText(getIn.you.manage);

      await organizer.addInitScript(() => {
        Object.defineProperty(navigator, "clipboard", {value: {writeText: async (text: string) => sessionStorage.setItem("copied", text)}});
      });
      await organizer.goto(`/${locale}/family/group-chat`);
      await expect(organizer.getByText(groupChat.languagesLead, {exact: false})).toBeVisible();
      const ownLanguage = organizer.getByRole("region", {name: messages.notify.groupChat.topic.draw, exact: true});
      const other = locale === "en" ? es : en;
      const otherLanguage = organizer.getByRole("region", {name: other.notify.groupChat.topic.draw, exact: true});
      await expect(ownLanguage).toContainText(messages.notify.groupChat.draw.split("{address}")[0].trim());
      await expect(otherLanguage).toContainText(other.notify.groupChat.draw.split("{address}")[0].trim());
      await expect(ownLanguage).toContainText(`/${locale}/sign-in?family=${f.familyId}`);
      await expect(otherLanguage).toContainText(`/${locale === "en" ? "es" : "en"}/sign-in?family=${f.familyId}`);
      // the organizer's own language comes first
      expect(await ownLanguage.evaluate((node, next) => Boolean(node.compareDocumentPosition(next!) & Node.DOCUMENT_POSITION_FOLLOWING),
        await otherLanguage.elementHandle())).toBe(true);
      await shot(organizer, `family-chat-bilingual-${locale}`);

      const otherCode = locale === "en" ? "es" : "en";
      await otherLanguage.getByRole("button", {name: groupChat.copyIn[otherCode], exact: true}).click();
      await expect(organizer.getByRole("status").filter({hasText: groupChat.copied})).toBeVisible();
      const copied = await organizer.evaluate(() => sessionStorage.getItem("copied"));
      expect(copied).toContain(other.notify.groupChat.draw.split("{address}")[0].trim());
      expect(copied).not.toContain(messages.notify.groupChat.draw.split("{address}")[0].trim());
      const whatsapp = new URL((await organizer.getByRole("link", {name: groupChat.whatsapp}).getAttribute("href"))!);
      const shared = whatsapp.searchParams.get("text")!;
      expect(shared.indexOf(messages.notify.groupChat.draw.split("{address}")[0].trim())).toBe(0);
      expect(shared).toContain(`\n\n${other.notify.groupChat.draw.split("{address}")[0].trim()}`);
    } finally {
      await f.close();
    }
  });
}

test("keeps one family chat message when everyone reads the same language", async ({browser}) => {
  const f = await family(browser, daysFromToday(25));
  try {
    await f.speak("Ivy", "en");
    const organizer = await f.signedIn("Holly");
    await organizer.goto("/en/family/group-chat");
    await expect(organizer.getByRole("region", {name: en.notify.groupChat.topic.draw, exact: true})).toBeVisible();
    await expect(organizer.locator("[data-chat-message]")).toHaveCount(1);
    await expect(organizer.getByText(en.notify.groupChat.languagesLead, {exact: false})).toHaveCount(0);
    await expect(organizer.getByRole("button", {name: en.notify.groupChat.copy, exact: true})).toBeVisible();
    await shot(organizer, "family-chat-single-language");
  } finally {
    await f.close();
  }
});
