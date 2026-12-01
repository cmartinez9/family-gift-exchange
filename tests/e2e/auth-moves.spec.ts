import {randomUUID} from "node:crypto";
import {writeFileSync} from "node:fs";
import {expect, test, type Page} from "@playwright/test";
import {eq} from "drizzle-orm";
import en from "../../messages/en.json" with {type: "json"};
import {issueKey} from "../../src/server/auth/access";
import {hashPin} from "../../src/server/auth/pin";
import {personalKeys, pinCredentials} from "../../src/server/auth/schema";
import {createSession, digest, secret} from "../../src/server/auth/session";
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {families, people} from "../../src/server/db/schema";
import {requireIssuedKey} from "../helpers/issued-key";
import {typePin} from "../helpers/pin-pad";

async function family(joined: boolean) {
  const database = connectDatabase(process.env.DATABASE_URL!);
  const familyId = randomUUID(), organizerId = randomUUID(), personId = randomUUID();
  const pepper = process.env.E2E_AUTH_SECRET!;
  await database.db.insert(families).values({id: familyId, name: "Winter motion"});
  await database.db.insert(people).values([
    {familyId, id: organizerId, displayName: "Holly", role: "organizer"},
    {familyId, id: personId, displayName: "Cedar", role: "member"},
  ]);
  if (joined) await database.db.insert(pinCredentials).values({familyId, personId, pinHash: await hashPin(pepper, "4268")});
  return {familyId, personId,
    async key() {
      const session = await runForFamily(database.db, familyId, tx => createSession(tx, familyId, organizerId, digest(secret()), "iphone", new Date()));
      const viewer = {familyId, personId: organizerId, actingAs: organizerId, sessionId: session.id, isOrganizer: true};
      const issued = requireIssuedKey(await runForFamily(database.db, familyId, tx => issueKey(tx, viewer, personId, joined ? "reset" : "share", pepper, new Date())));
      return {code: issued.code,
        revoke: () => database.db.update(personalKeys).set({revokedAt: new Date()}).where(eq(personalKeys.id, issued.id)),
      };
    },
    async close() {
      await database.db.delete(families).where(eq(families.id, familyId));
      await database.close();
    },
  };
}

/** Delay a real server action without replacing its response, to exercise pending and completed states. */
async function delayAction(page: Page) {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route("**/*", async route => {
    if (route.request().method() === "POST" && route.request().headers()["next-action"]) {
      entered.resolve();
      await release.promise;
    }
    await route.continue();
  });
  return {entered: entered.promise, release: () => release.resolve()};
}

const atRest = (page: Page) => page.waitForFunction(() => !document.documentElement.dataset.move && !document.documentElement.matches(":active-view-transition"));
test.use({serviceWorkers: "block"});

test("a wrong PIN retains its move while pending, clears it on refusal, and allows a correct retry", async ({page}, info) => {
  const fixture = await family(true);
  let delayed: Awaited<ReturnType<typeof delayAction>> | undefined;
  try {
    await page.goto(`/en/sign-in?family=${fixture.familyId}&all=1`);
    await page.getByRole("link", {name: "Cedar", exact: true}).click();
    await expect(page.getByRole("heading", {name: en.getIn.enter.title, exact: true})).toBeVisible();
    await atRest(page);
    delayed = await delayAction(page);
    await typePin(page, "1111");
    await delayed.entered;
    await page.waitForTimeout(800);
    const pending = await page.locator("html").getAttribute("data-move");
    expect(pending).toBe("fade");
    delayed.release();
    await expect(page.getByRole("main").getByRole("alert")).toContainText("4 more tries");
    await atRest(page);
    const settled = await page.locator("html").getAttribute("data-move");
    await page.screenshot({path: info.outputPath("wrong-pin-settled.png")});
    writeFileSync(info.outputPath("wrong-pin-lifecycle.json"), JSON.stringify({pending, settled}, null, 2));
    await typePin(page, "4268");
    await expect(page).toHaveURL(/\/en$/);
    await atRest(page);
    await page.screenshot({path: info.outputPath("correct-pin-home.png")});
  } finally { delayed?.release(); await fixture.close(); }
});

for (const first of [true, false]) {
  test(`a revoked ${first ? "first" : "replacement"} printed key clears its completed move and leaves the PIN form usable`, async ({page}, info) => {
    const fixture = await family(!first);
    let delayed: Awaited<ReturnType<typeof delayAction>> | undefined;
    try {
      const key = await fixture.key();
      await page.goto(`/en/sign-in?family=${fixture.familyId}&join=1`);
      await page.getByLabel(en.auth.keyCode, {exact: true}).fill(key.code);
      await page.getByRole("button", {name: en.auth.checkCode, exact: true}).click();
      await page.getByRole("button", {name: en.getIn.hello.yes, exact: true}).click();
      await expect(page.getByRole("heading", {name: en.getIn.pin.makeTitle, exact: true})).toBeVisible();
      await typePin(page, "5281");
      await expect(page.getByRole("heading", {name: en.getIn.pin.againTitle, exact: true})).toBeVisible();
      await atRest(page);
      await key.revoke();
      delayed = await delayAction(page);
      await typePin(page, "5281");
      await delayed.entered;
      await page.waitForTimeout(800);
      const pending = await page.locator("html").getAttribute("data-move");
      expect(pending).toBe(first ? "step" : "fade");
      delayed.release();
      await expect(page.getByRole("main").getByRole("alert")).toContainText(en.getIn.pin.problem);
      await atRest(page);
      const settled = await page.locator("html").getAttribute("data-move");
      await expect(page.getByRole("heading", {name: en.getIn.pin.makeTitle, exact: true})).toBeVisible();
      await page.screenshot({path: info.outputPath("revoked-key-settled.png")});
      writeFileSync(info.outputPath("revoked-key-lifecycle.json"), JSON.stringify({first, pending, settled}, null, 2));
      await typePin(page, "6392");
      await expect(page.getByRole("heading", {name: en.getIn.pin.againTitle, exact: true})).toBeVisible();
    } finally { delayed?.release(); await fixture.close(); }
  });
}

test("the installation fingertip glides between scenes and Back reverses the onboarding step", async ({page}, info) => {
  const fixture = await family(true);
  try {
    await page.goto(`/en/sign-in?family=${fixture.familyId}&person=${fixture.personId}`);
    await typePin(page, "4268");
    await expect(page).toHaveURL(/\/en$/);
    await page.goto("/en/welcome/list");
    await page.getByRole("link", {name: en.getIn.add.nextHomeScreen, exact: true}).click();
    const guide = en.homeScreenGuide;
    await expect(page.getByRole("button", {name: guide.pause, exact: true})).toBeVisible();
    await atRest(page);
    await page.getByRole("button", {name: guide.pause, exact: true}).click();
    await page.getByRole("button", {name: guide.showStep.replace("{step}", "1"), exact: true}).click();
    const finger = page.locator(".fge-hs-finger");
    await finger.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
    await page.getByRole("button", {name: guide.showStep.replace("{step}", "2"), exact: true}).click();
    await page.waitForFunction(() => document.querySelector(".fge-hs-finger")?.getAnimations()
      .some(animation => animation instanceof CSSTransition && animation.transitionProperty === "transform"));
    const movement = await finger.evaluate(element => {
      const animation = element.getAnimations().find(animation => animation instanceof CSSTransition && animation.transitionProperty === "transform")!;
      const timing = animation.effect!.getTiming();
      const frames = (animation.effect as KeyframeEffect).getKeyframes();
      animation.pause();
      const transforms = [0, Number(timing.duration) / 2, Number(timing.duration)].map(time => {
        animation.currentTime = time;
        return getComputedStyle(element).transform;
      });
      animation.currentTime = Number(timing.duration) / 2;
      return {timing, frames, transforms};
    });
    expect(Number(movement.timing.duration)).toBeGreaterThan(0);
    expect(movement.timing.easing).toBe("cubic-bezier(0.32, 0.72, 0, 1)");
    expect(new Set(movement.transforms).size).toBe(3);
    await page.screenshot({path: info.outputPath("guide-fingertip-mid-glide.png")});
    await finger.evaluate(element => element.getAnimations().forEach(animation => animation.finish()));
    await page.evaluate(() => {
      const start = document.startViewTransition;
      document.startViewTransition = function (...args) {
        const transition = start.apply(this, args);
        void transition.ready.then(() => {
          const observed = {move: document.documentElement.dataset.move,
            effects: document.getAnimations().map(animation => ({name: (animation as CSSAnimation).animationName, timing: animation.effect?.getTiming()}))};
          (window as unknown as {__onboardingBack: typeof observed}).__onboardingBack = observed;
        }, () => {});
        return transition;
      };
    });
    await page.locator("[data-back-row] a").first().click();
    await expect(page.getByRole("heading", {name: en.getIn.add.title, exact: true})).toBeVisible();
    await atRest(page);
    const back = await page.evaluate(() => (window as unknown as {__onboardingBack: {move: string; effects: {name: string; timing: EffectTiming}[]}}).__onboardingBack);
    expect(back.move).toBe("step-back");
    expect(back.effects.some(effect => effect.name === "fge-step-back-in" && effect.timing.duration === 300)).toBe(true);
    writeFileSync(info.outputPath("guide-and-onboarding-motion.json"), JSON.stringify({movement, back}, null, 2));
    await page.screenshot({path: info.outputPath("guide-back-to-list.png")});
  } finally { await fixture.close(); }
});
