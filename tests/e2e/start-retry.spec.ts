import {randomUUID} from "node:crypto";
import {expect, test} from "@playwright/test";
import {eq} from "drizzle-orm";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {families, people} from "../../src/server/db/schema";
import {typePin} from "../helpers/pin-pad";
import {enterInvite, organizerInvite} from "../helpers/start-family";

test.use({reducedMotion: "reduce", viewport: {width: 402, height: 790}});

for (const language of ["en", "es"] as const) {
  const t = language === "en" ? en : es;
  test(`${language}: correcting a refused invitation preserves the names and confirmed PIN`, async ({page}) => {
    const familyName = `Retry ${randomUUID().slice(0, 8)}`;
    const name = "Juniper";
    const posts: string[] = [];
    page.on("request", request => {
      if (request.method() === "POST") posts.push(request.url());
    });
    let familyId: string | undefined;
    const {db, close} = connectDatabase(process.env.DATABASE_URL!);
    try {
      let releaseScripts!: () => void;
      const scriptsReady = new Promise<void>((resolve) => { releaseScripts = resolve; });
      const scripts = "**/_next/static/**/*.js";
      await page.route(scripts, async (route) => {
        await scriptsReady;
        await route.continue();
      });
      try {
        await page.goto(`/${language}/start`, {waitUntil: "commit"});
        await expect(page.getByLabel(t.auth.organizerInvite, {exact: true})).toBeDisabled();
        await expect(page.getByRole("button", {name: t.auth.continue, exact: true})).toBeDisabled();
      } finally {
        releaseScripts();
      }
      await page.waitForLoadState();
      await page.unroute(scripts);
      // The invite step advances locally, even for a wrong code; creation validates it at the end.
      await enterInvite(page, "incorrect-organizer-invitation-4268", language);
      const title = page.getByRole("heading", {name: t.auth.familyStepTitle, exact: true});
      await expect(title).toBeFocused();
      await page.getByLabel(t.auth.familyName, {exact: true}).fill("   ");
      await page.getByLabel(t.auth.yourName, {exact: true}).fill(name);
      await page.getByRole("button", {name: t.auth.continue, exact: true}).click();
      await expect(page.getByRole("main").getByRole("alert")).toContainText(t.auth.feedback.invalidName);
      expect(posts).toEqual([]);

      await page.getByLabel(t.auth.familyName, {exact: true}).fill(familyName);
      await page.getByLabel(t.auth.familyName, {exact: true}).blur();
      await page.getByRole("button", {name: t.auth.back, exact: true}).click();
      await expect(page.getByLabel(t.auth.organizerInvite, {exact: true})).toHaveValue("incorrect-organizer-invitation-4268");
      await page.getByRole("button", {name: t.auth.continue, exact: true}).click();
      await expect(page.getByLabel(t.auth.familyName, {exact: true})).toHaveValue(familyName);
      await expect(page.getByLabel(t.auth.yourName, {exact: true})).toHaveValue(name);
      await page.getByRole("button", {name: t.auth.continue, exact: true}).click();
      await expect(page.getByRole("heading", {name: t.getIn.pin.makeTitle, exact: true})).toBeVisible();
      expect(posts).toEqual([]);
      await typePin(page, "4268");
      await expect(page.getByRole("heading", {name: t.getIn.pin.againTitle, exact: true})).toBeVisible();
      await typePin(page, "4268");
      await expect(page.getByRole("main").getByRole("alert")).toContainText(t.auth.feedback.inviteInvalid);
      await expect(page.getByLabel(t.auth.organizerInvite, {exact: true})).toBeVisible();
      expect((await page.context().cookies()).some(cookie => cookie.name === "__Host-fge-session")).toBe(false);
      expect(await db.select({id: families.id}).from(families).where(eq(families.name, familyName))).toEqual([]);
      await page.screenshot({path: test.info().outputPath(`${language}-invalid-invite.png`), fullPage: true});

      // Only the code needs retyping: Continue creates the family without asking for names or PIN again.
      await page.getByLabel(t.auth.organizerInvite, {exact: true}).fill(organizerInvite());
      await page.getByRole("button", {name: t.auth.continue, exact: true}).click();
      await expect(page.getByRole("heading", {name: t.getIn.face.title, exact: true})).toBeVisible();
      familyId = (await page.context().cookies()).find(cookie => cookie.name === "__Host-fge-session")!.value.split(".")[0];
      const [saved] = await db.select({name: families.name}).from(families).where(eq(families.id, familyId));
      expect(saved.name).toBe(familyName);
      const [organizer] = await runForFamily(db, familyId, tx => tx.select({name: people.displayName, role: people.role}).from(people));
      expect(organizer).toEqual({name, role: "organizer"});
      await page.screenshot({path: test.info().outputPath(`${language}-corrected-invite-created.png`), fullPage: true});
    } finally {
      if (familyId) await runForFamily(db, familyId, tx => tx.delete(families).where(eq(families.id, familyId!)).execute());
      await close();
    }
  });
}
