import {randomUUID} from "node:crypto";
import {writeFileSync} from "node:fs";
import {expect, test, type BrowserContext, type Page} from "@playwright/test";
import {and, eq} from "drizzle-orm";
import en from "../../messages/en.json" with {type: "json"};
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {exchanges, families, items, participants, people} from "../../src/server/db/schema";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {pinCredentials} from "../../src/server/auth/schema";
import {assignments, drawRuleSnapshots, questions} from "../../src/server/draw/schema";
import {drawSeal, sealText} from "../../src/server/draw/sealing";
import {startFamily} from "../helpers/start-family";

// Every move between screens plays as one view transition, in full, the way design/DESIGN.md#motion names it:
// tabs crossfade, going deeper slides in and back is its mirror, the pass opens into your person's page and
// closes back into it, and an edge swipe carries on from where the finger let go. With reduced motion every
// move is a quick crossfade. A move cut short (a part of the page taken away while it plays) or one that
// plays the wrong way fails here.
const names = ["Holly", "Cedar", "Juniper", "Maple"] as const;
type Name = (typeof names)[number];
type Move = {move?: string; start: number; ready?: number; end?: number; animations: string[]};
type Surface = {
  move: string | null; url: string;
  animations: {pseudo: string | null; name: string; timing: EffectTiming; frames: ComputedKeyframe[]}[];
  cards: {arrived: boolean; animation: string}[];
};
declare global {
  interface Window {
    __retained?: Element;
    __submits: (string | null)[];
    __surfaces: Surface[];
    __moves: Move[];
  }
}

/** A drawn exchange where Cedar has opened his person, Juniper. */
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
  return {ids, exchangeId,
    async withdraw() {
      await database.db.update(participants).set({status: "out"})
        .where(and(eq(participants.exchangeId, exchangeId), eq(participants.personId, ids.Cedar)));
    },
    async addQuestions() {
      for (const text of ["Which colour?", "Which size?"]) {
        const id = randomUUID();
        const binding = {familyId, exchangeId, giverId: ids.Holly, questionId: id, version: 1};
        await database.db.insert(questions).values({familyId, exchangeId, id, askerId: ids.Holly, drawVersion: 1,
          recipientSealed: sealText(key, {...binding, field: "question-recipient"}, ids.Cedar),
          text: sealText(key, {...binding, field: "question-text"}, text).toString("base64")});
      }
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

/** Records each view transition: the move written on the page, how long it ran, and what it animated. */
function recordMoves() {
  const moves: Move[] = [];
  (window as unknown as {__moves: Move[]}).__moves = moves;
  const start = Document.prototype.startViewTransition;
  if (!start) return;
  Document.prototype.startViewTransition = function (this: Document, argument: never) {
    const move: Move = {move: document.documentElement.dataset.move, start: performance.now(), animations: []};
    moves.push(move);
    const transition = start.call(this, argument);
    transition.ready.then(() => {
      move.ready = performance.now();
      move.move = document.documentElement.dataset.move;
      move.animations = document.getAnimations().filter((animation) => (animation.effect as KeyframeEffect | null)?.pseudoElement)
        .map((animation) => `${(animation.effect as KeyframeEffect).pseudoElement} ${(animation as CSSAnimation).animationName}`);
    }, () => {});
    transition.finished.then(() => { move.end = performance.now(); }, () => {});
    return transition;
  } as typeof start;
}

/** Does `act`, then waits for the move it starts to finish and returns it. */
async function moveBy(page: Page, act: () => Promise<void>) {
  const before = await page.evaluate(() => (window as unknown as {__moves: Move[]}).__moves.length);
  await act();
  await page.waitForFunction((count) => {
    const moves = (window as unknown as {__moves: Move[]}).__moves;
    return moves.length > count && moves.every((move) => move.end !== undefined);
  }, before);
  return page.evaluate(() => (window as unknown as {__moves: Move[]}).__moves.at(-1)!);
}

const tabs = (page: Page) => page.getByRole("navigation", {name: en.ui.tabs.label});
const backRow = (page: Page) => page.locator("[data-back-row] a").first();

for (const reduced of [false, true]) {
  test.describe(reduced ? "with reduced motion" : "with motion", () => {
    test.use({reducedMotion: reduced ? "reduce" : "no-preference"});
    let fixture: Awaited<ReturnType<typeof family>>;

    test.beforeEach(async ({context, baseURL}) => {
      fixture = await family();
      await fixture.signIn(context, baseURL!, "Cedar");
      await context.addInitScript(recordMoves);
    });
    test.afterEach(async () => fixture.close());

    test("every move between screens plays in full, the way it was asked for", async ({page, browserName}) => {
      test.skip(!await page.evaluate(() => "startViewTransition" in document), "this browser has no view transitions");
      /** The move, its full length, and the motion that draws it; reduced motion crossfades in 160ms. */
      const expectMove = (move: Move, name: string, length: number, motion: string) => {
        expect(move.move).toBe(name);
        // Preparation includes the server render and snapshot capture; only ready-to-finished is playback.
        expect(move.ready, `${name} captured its snapshots`).toBeDefined();
        const played = move.end! - move.ready!;
        expect(played, `${name} played in full`).toBeGreaterThanOrEqual((reduced ? 160 : length) * 0.85);
        // Accepted WebKit time budget for the sweater look; Chromium keeps its original ceiling.
        expect(played, `${name} took no longer than it should`).toBeLessThan((reduced ? 160 : length) + (browserName === "webkit" ? 900 : 400));
        expect(move.animations.join(" ")).toContain(reduced ? "fge-fade-in" : motion);
      };
      await page.goto("/en");
      await expect(page.getByRole("heading", {level: 1, name: en.ui.tabs.home, exact: true})).toBeVisible();

      expectMove(await moveBy(page, () => tabs(page).getByRole("link", {name: en.ui.tabs.family}).click()), "tab", 200, "fge-fade-in");
      // the bar stays put between tabs, and leaves with its screen going deeper
      expectMove(await moveBy(page, () => page.locator("[data-pass]").click()), "open", 360, "fge-open");
      await expect(tabs(page)).toBeHidden();
      expectMove(await moveBy(page, () => backRow(page).click()), "close", 360, "fge-close");
      await expect(tabs(page)).toBeVisible();

      const pushed = await moveBy(page, () => page.getByRole("link", {name: /^Maple/}).click());
      expectMove(pushed, "push", 360, "fge-from-right");
      if (!reduced) expect(pushed.animations.join(" ")).toContain("fge-tabbar");
      expectMove(await moveBy(page, () => backRow(page).click()), "back", 360, "fge-from-parent");

      await page.getByRole("link", {name: /^Maple/}).click();
      await expect(backRow(page)).toBeVisible();
      await page.waitForFunction(() => (window as unknown as {__moves: Move[]}).__moves.every((move) => move.end !== undefined));
      const before = await page.evaluate(() => (window as unknown as {__moves: Move[]}).__moves.length);
      await page.mouse.move(5, 420);
      await page.mouse.down();
      await page.mouse.move(200, 420, {steps: 12});
      await page.mouse.up();
      await expect(page).toHaveURL(/\/en\/lists$/);
      await page.waitForFunction(() => (window as unknown as {__moves: Move[]}).__moves.every((move) => move.end !== undefined));
      // the parent asked for at the start of the drag may arrive as its own quiet update; the move is the one that animates
      const swiped = (await page.evaluate((count) => (window as unknown as {__moves: Move[]}).__moves.slice(count), before))
        .find((move) => move.animations.length > 0);
      expect(swiped?.move, JSON.stringify(swiped)).toBe("swipe");
      expect(swiped!.animations.join(" ")).toContain(reduced ? "fge-fade-in" : "fge-swipe-out");
      await expect(page).toHaveURL(/\/en\/lists$/);
    });
  });
}

test("a scrolled person page closes onto the pass after the destination scroll resets", async ({page, context, baseURL, browserName}, info) => {
  const fixture = await family();
  type Alignment = {move?: string; snapshotTop: number; displacement: number; targetTop: number};
  try {
    await fixture.signIn(context, baseURL!, "Cedar");
    await context.addInitScript(() => {
      const start = Document.prototype.startViewTransition;
      Document.prototype.startViewTransition = function (this: Document, argument: never) {
        const transition = start.call(this, argument);
        transition.ready.then(() => {
          if (document.documentElement.dataset.move !== "close") return;
          const closing = document.getAnimations().find((animation) => (animation as CSSAnimation).animationName === "fge-close");
          const effect = closing?.effect as KeyframeEffect | null;
          const last = effect?.getKeyframes().at(-1);
          const card = document.querySelector("[data-pass]");
          if (!effect?.pseudoElement || !last || !card) return;
          const group = getComputedStyle(document.documentElement, effect.pseudoElement.replace("old(", "group("));
          (window as unknown as {__closeAlignment: Alignment}).__closeAlignment = {
            move: document.documentElement.dataset.move,
            snapshotTop: (parseFloat(group.top) || 0) + new DOMMatrixReadOnly(group.transform).m42,
            displacement: new DOMMatrixReadOnly(String(last.transform ?? "none")).m42,
            targetTop: card.getBoundingClientRect().top,
          };
        }, () => {});
        return transition;
      } as typeof start;
    });
    await page.goto("/en");
    await page.locator("[data-pass]").click();
    const back = page.locator("[data-back-row] a").first();
    await expect(back).toBeVisible();
    await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition") && !document.documentElement.dataset.move);
    await page.evaluate(() => window.scrollTo(0, 20));
    expect(await page.evaluate(() => window.scrollY)).toBe(20);
    if (browserName === "webkit") {
      // A coordinate tap preserves the scroll, as a finger does, rather than scrolling the back row into view.
      const box = (await back.boundingBox())!;
      await page.touchscreen.tap(box.x + 24, Math.max(4, box.y + box.height - 12));
    } else {
      await back.click();
    }
    await expect(page).toHaveURL(/\/en$/);
    await page.waitForFunction(() => Boolean((window as unknown as {__closeAlignment?: Alignment}).__closeAlignment));
    const alignment = await page.evaluate(() => (window as unknown as {__closeAlignment: Alignment}).__closeAlignment);
    await info.attach("closing-pass-alignment", {body: JSON.stringify(alignment, null, 2), contentType: "application/json"});
    await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition"));
    await page.screenshot({path: info.outputPath("scrolled-pass-return.png")});
    expect(alignment.move).toBe("close");
    expect(Math.abs(alignment.snapshotTop + alignment.displacement - alignment.targetTop), JSON.stringify(alignment)).toBeLessThan(1);
  } finally {
    await fixture.close();
  }
});

test("a close keeps its choreography until the browser finishes the animation", async ({page, context, baseURL}, info) => {
  const fixture = await family();
  try {
    await fixture.signIn(context, baseURL!, "Cedar");
    await page.goto("/en");
    await expect(page.locator(".fge-tabbar")).toHaveAttribute("data-ready", "true");
    await page.locator("[data-pass]").click();
    await expect(backRow(page)).toBeVisible();
    await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition") && !document.documentElement.dataset.move);
    await page.evaluate(() => {
      const start = document.startViewTransition;
      document.startViewTransition = function (this: Document, argument: never) {
        const transition = start.call(this, argument);
        transition.ready.then(() => {
          if (document.documentElement.dataset.move !== "close") return;
          // Hold the real browser animation halfway through, as when rendering falls behind its wall clock.
          for (const animation of document.getAnimations()) {
            if (!(animation.effect as KeyframeEffect | null)?.pseudoElement || Number(animation.effect?.getTiming().duration) <= 0) continue;
            animation.pause();
            animation.currentTime = 180;
          }
          (window as unknown as {__closeHeld: boolean}).__closeHeld = true;
        }, () => {});
        return transition;
      } as typeof start;
    });
    await backRow(page).click();
    await page.waitForFunction(() => (window as unknown as {__closeHeld?: boolean}).__closeHeld);
    await page.waitForTimeout(650);
    const observed = await page.evaluate(() => ({
      move: document.documentElement.dataset.move ?? null,
      active: document.documentElement.matches(":active-view-transition"),
      animations: document.getAnimations().filter((animation) => (animation.effect as KeyframeEffect | null)?.pseudoElement)
        .map((animation) => ({name: (animation as CSSAnimation).animationName, time: animation.currentTime, state: animation.playState})),
    }));
    writeFileSync(info.outputPath("held-close-lifecycle.json"), JSON.stringify(observed, null, 2));
    expect(observed.move, JSON.stringify(observed)).toBe("close");
    expect(observed.animations.some(({name, state}) => name === "fge-close" && state === "paused")).toBe(true);
    await page.screenshot({path: info.outputPath("held-close-after-cleanup-deadline.png")});
    await page.evaluate(() => {
      for (const animation of document.getAnimations()) {
        if ((animation.effect as KeyframeEffect | null)?.pseudoElement) animation.finish();
      }
    });
    await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition") && !document.documentElement.dataset.move);
    await expect(page.locator("[data-pass]")).toBeVisible();
  } finally {
    await page.evaluate(() => {
      for (const animation of document.getAnimations()) {
        if ((animation.effect as KeyframeEffect | null)?.pseudoElement) animation.finish();
      }
    }).catch(() => {});
    await fixture.close();
  }
});


/** Waits for the browser's real playback and the app's move cleanup, not a fixed animation timeout. */
async function atRest(page: Page) {
  await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition") && !document.documentElement.dataset.move);
}

async function swipe(page: Page, distance = 190) {
  const box = (await page.locator("[data-edge-swipe]").boundingBox())!;
  await page.mouse.move(box.x + 5, 300);
  await page.mouse.down();
  await page.mouse.move(box.x + 5 + distance, 300, {steps: 12});
  // A short, slow drag must cancel instead of being interpreted as a flick.
  if (distance < 120) await page.waitForTimeout(450);
  await page.mouse.up();
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
}

for (const reduced of [false, true]) {
  test(`a query-only swipe restores the retained page and a short swipe cancels (reduced: ${reduced})`, async ({page, context, baseURL}, info) => {
    const fixture = await family();
    try {
      await fixture.signIn(context, baseURL!, "Cedar");
      await page.emulateMedia({reducedMotion: reduced ? "reduce" : "no-preference"});
      await page.goto(`/en/lists/${fixture.ids.Cedar}`);
      await page.getByRole("link", {name: en.lists.addSomething, exact: true}).click();
      await expect(page.getByRole("heading", {name: en.lists.newLink, exact: true})).toBeVisible();
      await page.getByRole("link", {name: en.lists.enterYourself, exact: true}).click();
      await expect(page.getByRole("heading", {name: en.lists.newNote, exact: true})).toBeVisible();
      await atRest(page);
      await page.locator("[data-edge-swipe]").evaluate(element => { window.__retained = element; });
      await swipe(page);
      await expect(page).toHaveURL(/kind=link$/);
      await expect(page.getByRole("heading", {name: en.lists.newLink, exact: true})).toBeVisible();
      await atRest(page);
      expect(await page.locator("[data-edge-swipe]").evaluate(element => element === window.__retained)).toBe(true);
      await expect(page.locator("[data-edge-swipe]")).toHaveCSS("transform", "none");
      expect(await page.locator("[data-edge-swipe]").evaluate(element => getComputedStyle(element.previousElementSibling!).display)).toBe("none");
      expect((await page.locator("[data-edge-swipe]").boundingBox())!.x).toBe(0);
      await page.screenshot({path: info.outputPath("query-swipe-restored.png")});
      await swipe(page, 35);
      await page.waitForTimeout(400);
      await expect(page).toHaveURL(/kind=link$/);
      await expect(page.locator("[data-edge-swipe]")).toHaveCSS("transform", "none");
      await expect(page.getByLabel(en.lists.url, {exact: true})).toBeVisible();
      await page.screenshot({path: info.outputPath("short-swipe-cancelled.png")});
    } finally { await fixture.close(); }
  });
}

test("sheet saves and active-tab taps leave the retained screen with no pending move", async ({page, context, baseURL}, info) => {
  const fixture = await family();
  try {
    await fixture.signIn(context, baseURL!, "Cedar");
    await context.addInitScript(() => {
      window.__submits = [];
      document.addEventListener("submit", () => queueMicrotask(() => {
        window.__submits.push(document.documentElement.dataset.move ?? null);
      }), true);
    });
    await page.goto(`/en/lists/${fixture.ids.Cedar}`);
    await page.getByRole("link", {name: en.lists.editNamedItem.replace("{title}", "Cedar's wool scarf"), exact: true}).click();
    const sheet = page.getByRole("dialog", {name: en.lists.editItem, exact: true});
    await expect(sheet).toBeVisible();
    const opening = await sheet.locator(".fge-sheet-body").evaluate(element => element.getAnimations().map(animation => ({
      timing: animation.effect!.getTiming(), frames: (animation.effect as KeyframeEffect).getKeyframes(),
    })));
    expect(opening.some(animation => animation.timing.duration === 360 && animation.frames[0].transform === "translateY(100%)")).toBe(true);
    await sheet.locator(".fge-sheet-body").evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
    await page.screenshot({path: info.outputPath("edit-sheet-open.png")});
    await page.keyboard.press("Escape");
    await expect(sheet).not.toBeVisible();
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.getByRole("link", {name: en.lists.editNamedItem.replace("{title}", "Cedar's wool scarf"), exact: true}).click();
    await expect(sheet).toBeVisible();
    const reducedOpening = await sheet.locator(".fge-sheet-body").evaluate(element => element.getAnimations().map(animation => ({
      timing: animation.effect!.getTiming(), frames: (animation.effect as KeyframeEffect).getKeyframes(),
    })));
    expect(reducedOpening.some(animation => animation.timing.duration === 160 && animation.frames[0].opacity === "0" && !animation.frames[0].transform)).toBe(true);
    writeFileSync(info.outputPath("sheet-playback.json"), JSON.stringify({opening, reducedOpening}, null, 2));
    await sheet.getByLabel(en.lists.title, {exact: true}).fill("Cedar's winter scarf");
    const before = page.url();
    await sheet.getByRole("button", {name: en.lists.saveItem, exact: true}).click();
    await expect(sheet).not.toBeVisible();
    await expect(page.getByRole("article", {name: "Cedar's winter scarf", exact: true})).toBeVisible();
    expect(page.url()).toBe(before);
    expect(await page.evaluate(() => window.__submits)).toEqual([null]);
    await atRest(page);
    await tabs(page).getByRole("link", {name: en.ui.tabs.list, exact: true}).click();
    await atRest(page);
    await page.screenshot({path: info.outputPath("sheet-save-retained-list.png")});
    await tabs(page).getByRole("link", {name: en.ui.tabs.home, exact: true}).click();
    await atRest(page);
    await tabs(page).getByRole("link", {name: en.ui.tabs.home, exact: true}).click();
    await page.waitForTimeout(500);
    await atRest(page);
    await page.evaluate(() => scrollTo(0, 20));
    expect(await page.locator("[data-home-header]").evaluate(element => getComputedStyle(element, "::before").opacity)).not.toBe("0");
    await page.screenshot({path: info.outputPath("active-home-tab-settled.png")});
  } finally { await fixture.close(); }
});

test.describe("delayed action", () => {
  test.use({serviceWorkers: "block"});
test("a slow page save keeps its back move until the real server redirects", async ({page, context, baseURL}, info) => {
  test.setTimeout(45_000);
  const fixture = await family();
  let release: (() => void) | undefined;
  try {
    await fixture.signIn(context, baseURL!, "Cedar");
    await context.addInitScript(recordMoves);
    await page.goto(`/en/lists/${fixture.ids.Cedar}/items/new?kind=note`);
    await page.getByLabel(en.lists.title, {exact: true}).fill("A slow winter gift");
    let entered!: () => void;
    const blocked = new Promise<void>(resolve => { entered = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/*", async route => {
      if (route.request().method() === "POST" && route.request().headers()["next-action"]) {
        entered();
        await gate;
      }
      await route.continue();
    });
    await page.getByRole("button", {name: en.lists.saveItem, exact: true}).click();
    await blocked;
    await page.waitForTimeout(10_500);
    expect(await page.locator("html").getAttribute("data-move")).toBe("back");
    await page.screenshot({path: info.outputPath("save-still-pending-after-ten-seconds.png")});
    release!();
    await expect(page.getByRole("article", {name: "A slow winter gift", exact: true})).toBeVisible();
    await atRest(page);
    const moves = await page.evaluate(() => window.__moves);
    expect(moves.some((move: Move) => move.move === "back" && move.animations.some(name => name.includes("fge-to-right")))).toBe(true);
    writeFileSync(info.outputPath("slow-save-moves.json"), JSON.stringify(moves, null, 2));
    await tabs(page).getByRole("link", {name: en.ui.tabs.list, exact: true}).click();
    await atRest(page);
    await page.screenshot({path: info.outputPath("slow-save-returned-list.png")});
  } finally { release?.(); await fixture.close(); }
});

});

test("a pass opening belongs only to that visit after swipe and browser returns", async ({page, context, baseURL}, info) => {
  const fixture = await family();
  try {
    await fixture.signIn(context, baseURL!, "Cedar");
    await context.addInitScript(recordMoves);
    await page.goto("/en");
    await moveBy(page, () => page.locator("[data-pass]").click());
    await swipe(page);
    await expect(page).toHaveURL(/\/en$/);
    await atRest(page);
    await page.goBack();
    await expect(backRow(page)).toBeVisible();
    await page.waitForTimeout(800);
    const historyAfterSwipe = await page.evaluate(() => ({move: document.documentElement.dataset.move, active: document.documentElement.matches(":active-view-transition")}));
    const afterSwipe = await moveBy(page, () => backRow(page).click());
    expect(afterSwipe.move).toBe("back");
    await moveBy(page, () => page.locator("[data-pass]").click());
    await page.goBack();
    await expect(page).toHaveURL(/\/en$/);
    await page.waitForTimeout(800);
    const historyHome = await page.evaluate(() => ({move: document.documentElement.dataset.move, active: document.documentElement.matches(":active-view-transition")}));
    await page.goForward();
    await expect(backRow(page)).toBeVisible();
    await page.waitForTimeout(800);
    const historyPerson = await page.evaluate(() => ({move: document.documentElement.dataset.move, active: document.documentElement.matches(":active-view-transition")}));
    const afterBrowserReturn = await moveBy(page, () => backRow(page).click());
    writeFileSync(info.outputPath("retired-opening-moves.json"), JSON.stringify({historyAfterSwipe, historyHome, historyPerson, afterSwipe, afterBrowserReturn}, null, 2));
    await page.screenshot({path: info.outputPath("retired-opening-returned-home.png")});
    expect(afterBrowserReturn.move).toBe("back");
  } finally { await fixture.close(); }
});

test("Answer uses back rather than a stale pass close and later question cards still animate", async ({page, context, baseURL}, info) => {
  const fixture = await family();
  try {
    await fixture.addQuestions();
    await fixture.signIn(context, baseURL!, "Cedar");
    await context.addInitScript(recordMoves);
    await page.goto("/en");
    await moveBy(page, () => page.locator("[data-pass]").click());
    expect((await moveBy(page, () => backRow(page).click())).move).toBe("close");
    await moveBy(page, () => page.getByRole("link", {name: en.homeScreen.questionButton, exact: true}).click());
    await expect(page).toHaveURL(/answer=1$/);
    await expect(page.locator(".fge-arrive > [data-arrived]").first()).toBeVisible();
    await page.getByLabel(en.draw.answerLabel, {exact: true}).fill("Forest green");
    await page.getByRole("button", {name: en.draw.answerButton, exact: true}).click();
    await expect(page.getByRole("heading", {name: "Which size?", exact: true})).toBeVisible();
    const card = page.locator(".fge-arrive > *").filter({has: page.getByRole("heading", {name: "Which size?", exact: true})});
    expect(await card.getAttribute("data-arrived")).toBeNull();
    expect(await card.evaluate(element => getComputedStyle(element).animationName)).not.toBe("none");
    await page.screenshot({path: info.outputPath("next-question-card.png")});
    const returned = await moveBy(page, () => backRow(page).click());
    expect(returned.move).toBe("back");
    await expect(page).toHaveURL(/\/en$/);
    writeFileSync(info.outputPath("answer-return-move.json"), JSON.stringify(returned, null, 2));
  } finally { await fixture.close(); }
});

test("a vanished destination pass makes the return use back", async ({page, context, baseURL}, info) => {
  const fixture = await family();
  try {
    await fixture.signIn(context, baseURL!, "Cedar");
    await context.addInitScript(recordMoves);
    await page.goto("/en");
    await moveBy(page, () => page.locator("[data-pass]").click());
    await fixture.withdraw();
    const other = await context.newPage();
    await other.goto(baseURL! + "/en");
    await page.bringToFront();
    await other.close();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.locator("main[data-ground='pine']")).toHaveCount(0);
    await atRest(page);
    const returned = await moveBy(page, () => backRow(page).click());
    expect(returned.move).toBe("back");
    await expect(page.locator("[data-pass]")).toHaveCount(0);
    await page.screenshot({path: info.outputPath("missing-pass-returned-home.png")});
    writeFileSync(info.outputPath("missing-pass-move.json"), JSON.stringify(returned, null, 2));
  } finally { await fixture.close(); }
});

test("a form error clears its move while leaving the page usable", async ({page, context, baseURL}, info) => {
  const fixture = await family();
  try {
    await fixture.signIn(context, baseURL!, "Cedar");
    await page.goto(`/en/lists/${fixture.ids.Cedar}/items/new?kind=note`);
    await page.getByLabel(en.lists.title, {exact: true}).fill("   ");
    await page.getByRole("button", {name: en.lists.saveItem, exact: true}).click();
    await expect(page.getByRole("alert").filter({hasText: en.lists.feedback["invalid-item"]})).toBeVisible();
    await atRest(page);
    await expect(page.getByRole("heading", {name: en.lists.newNote, exact: true})).toBeVisible();
    await page.screenshot({path: info.outputPath("form-error-settled.png")});
    await page.getByLabel(en.lists.title, {exact: true}).fill("A corrected gift");
    await page.getByRole("button", {name: en.lists.saveItem, exact: true}).click();
    await expect(page.getByRole("article", {name: "A corrected gift", exact: true})).toBeVisible();
    await atRest(page);
  } finally { await fixture.close(); }
});

/** Observe real browser effects and the destination's card motion at snapshot readiness. */
function recordSurfaces() {
  window.__surfaces = [];
  const start = Document.prototype.startViewTransition;
  Document.prototype.startViewTransition = function (this: Document, argument: never) {
    const transition = start.call(this, argument);
    transition.ready.then(() => {
      window.__surfaces.push({
        move: document.documentElement.dataset.move ?? null,
        url: location.href,
        animations: document.getAnimations().filter(animation => (animation.effect as KeyframeEffect)?.pseudoElement).map(animation => ({
          pseudo: (animation.effect as KeyframeEffect).pseudoElement,
          name: (animation as CSSAnimation).animationName,
          timing: animation.effect!.getTiming(),
          frames: (animation.effect as KeyframeEffect).getKeyframes(),
        })),
        cards: Array.from(document.querySelectorAll(".fge-arrive > *, .fge-arrive-one, .fge-knit .fge-st")).map(element => ({
          arrived: element.hasAttribute("data-arrived"), animation: getComputedStyle(element).animationName,
        })),
      });
    }, () => {});
    return transition;
  } as typeof start;
}

test("setup steps glide their bar and Finish later arrives as one crossfade", async ({page, context}, info) => {
  test.setTimeout(60_000);
  await context.addInitScript(recordSurfaces);
  const familyId = await startFamily(page, {familyName: `Motion ${randomUUID().slice(0, 6)}`, name: "Holly", pin: "4268"});
  const database = connectDatabase(process.env.DATABASE_URL!);
  try {
    await page.getByRole("link", {name: en.auth.notNow, exact: true}).click();
    await expect(page.getByRole("heading", {name: en.draw.setup.exchangeTitle, exact: true})).toBeVisible();
    await page.getByLabel(en.draw.name, {exact: true}).fill("Winter motion");
    await page.getByRole("button", {name: en.draw.setup.nextPeople, exact: true}).click();
    await expect(page.getByRole("heading", {name: en.draw.setup.peopleTitle, exact: true})).toBeVisible();
    await page.getByLabel(en.draw.setup.addName, {exact: true}).fill("Cedar, Juniper, Maple");
    await page.getByRole("button", {name: en.draw.setup.add, exact: true}).click();
    await expect(page.getByRole("checkbox", {name: "Maple", exact: true})).toBeChecked();
    await atRest(page);
    await backRow(page).click();
    await expect(page.getByRole("heading", {name: en.draw.setup.exchangeTitle, exact: true})).toBeVisible();
    await atRest(page);
    const backwards = await page.evaluate(() => window.__surfaces.at(-1)!);
    expect(backwards.move).toBe("step-back");
    await page.getByRole("button", {name: en.draw.setup.nextPeople, exact: true}).click();
    await expect(page.getByRole("heading", {name: en.draw.setup.peopleTitle, exact: true})).toBeVisible();
    await atRest(page);
    const from = (await page.locator("[data-step-bar]").boundingBox())!;
    await page.getByRole("button", {name: en.draw.setup.nextHouses, exact: true}).click();
    await expect(page.getByRole("heading", {name: en.draw.setup.housesTitle, exact: true})).toBeVisible();
    await atRest(page);
    const to = (await page.locator("[data-step-bar]").boundingBox())!;
    const observations = await page.evaluate(() => window.__surfaces);
    const step = observations.filter((surface) => surface.move === "step").at(-1)!;
    const group = step.animations.find((animation) => animation.pseudo === "::view-transition-group(fge-steps)")!;
    expect(Math.abs(to.y - from.y)).toBeGreaterThan(1);
    expect(group, JSON.stringify(step)).toBeTruthy();
    expect(group.timing.duration).toBe(300);
    expect(group.frames[0].easing).toBe("cubic-bezier(0.32, 0.72, 0, 1)");
    expect(group.frames.length).toBeGreaterThan(1);
    await page.screenshot({path: info.outputPath("setup-step-three.png")});
    await page.getByRole("link", {name: en.draw.setup.nextDraw, exact: true}).click();
    await page.getByRole("button", {name: en.draw.drawNames, exact: true}).click();
    await expect(page.getByRole("heading", {name: en.draw.setup.sealedTitle, exact: true})).toBeVisible();
    await page.getByRole("link", {name: en.draw.setup.nextKeys, exact: true}).click();
    await expect(page.getByRole("heading", {level: 1, name: en.auth.sendKeys, exact: true})).toBeVisible();
    await atRest(page);
    await page.getByRole("link", {name: en.draw.keys.finishLater, exact: true}).click();
    await expect(page).toHaveURL(/\/en$/);
    await atRest(page);
    const all = await page.evaluate(() => window.__surfaces);
    const arrival = all.at(-1)!;
    expect(arrival.animations.some((animation) => animation.name === "fge-fade-in")).toBe(true);
    expect(arrival.cards.length).toBeGreaterThan(0);
    expect(arrival.cards.every((card) => card.arrived && card.animation === "none"), JSON.stringify(arrival.cards)).toBe(true);
    writeFileSync(info.outputPath("setup-and-fallback-playback.json"), JSON.stringify({from, to, observations: all}, null, 2));
    await page.screenshot({path: info.outputPath("finish-later-home.png")});
    await page.goBack();
    await expect(page.getByRole("heading", {level: 1, name: en.auth.sendKeys, exact: true})).toBeVisible();
    await atRest(page);
    const historyMove = await page.locator("html").getAttribute("data-move");
    const before = await page.evaluate(() => window.__surfaces.length);
    await page.getByRole("link", {name: en.draw.keys.finishLater, exact: true}).click();
    await expect(page).toHaveURL(/\/en$/);
    await page.waitForFunction(count => window.__surfaces.length > count, before);
    await atRest(page);
    const repeated = await page.evaluate(() => window.__surfaces.at(-1)!);
    writeFileSync(info.outputPath("finish-later-after-browser-back.json"), JSON.stringify({historyMove, repeated}, null, 2));
    await page.screenshot({path: info.outputPath("finish-later-after-browser-back.png")});
    expect(historyMove).toBeNull();
    expect(repeated.move).toBeNull();
    expect(repeated.animations.some((animation) => animation.name === "fge-fade-in" && animation.timing.duration === 200)).toBe(true);
    expect(repeated.cards.length).toBeGreaterThan(0);
    expect(repeated.cards.every((card) => card.arrived && card.animation === "none"), JSON.stringify(repeated.cards)).toBe(true);
  } finally {
    await database.db.delete(families).where(eq(families.id, familyId));
    await database.close();
  }
});
