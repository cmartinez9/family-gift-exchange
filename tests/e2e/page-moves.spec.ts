import {randomUUID} from "node:crypto";
import {writeFileSync} from "node:fs";
import {expect, test, type BrowserContext, type Page} from "@playwright/test";
import {eq} from "drizzle-orm";
import en from "../../messages/en.json" with {type: "json"};
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {exchanges, families, items, participants, people} from "../../src/server/db/schema";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {pinCredentials} from "../../src/server/auth/schema";
import {assignments, drawRuleSnapshots} from "../../src/server/draw/schema";
import {drawSeal, sealText} from "../../src/server/draw/sealing";

// Every move between screens plays as one view transition, in full, the way design/DESIGN.md#motion names it:
// tabs crossfade, going deeper slides in and back is its mirror, the pass opens into your person's page and
// closes back into it, and an edge swipe carries on from where the finger let go. With reduced motion every
// move is a quick crossfade. A move cut short (a part of the page taken away while it plays) or one that
// plays the wrong way fails here.
const names = ["Holly", "Cedar", "Juniper", "Maple"] as const;
type Name = (typeof names)[number];
type Move = {move?: string; start: number; ready?: number; end?: number; animations: string[]};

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
  return {ids, async signIn(context: BrowserContext, origin: string, name: Name) {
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

    test("every move between screens plays in full, the way it was asked for", async ({page}) => {
      test.skip(!await page.evaluate(() => "startViewTransition" in document), "this browser has no view transitions");
      /** The move, its full length, and the motion that draws it; reduced motion crossfades in 160ms. */
      const expectMove = (move: Move, name: string, length: number, motion: string) => {
        expect(move.move).toBe(name);
        // Preparation includes the server render and snapshot capture; only ready-to-finished is playback.
        expect(move.ready, `${name} captured its snapshots`).toBeDefined();
        const played = move.end! - move.ready!;
        expect(played, `${name} played in full`).toBeGreaterThanOrEqual((reduced ? 160 : length) * 0.85);
        expect(played, `${name} took no longer than it should`).toBeLessThan((reduced ? 160 : length) + 400);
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
      const start = Document.prototype.startViewTransition;
      Document.prototype.startViewTransition = function (this: Document, argument: never) {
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
