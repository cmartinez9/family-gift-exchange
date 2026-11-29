import {randomUUID} from "node:crypto";
import {mkdirSync} from "node:fs";
import {expect, test, type Page} from "@playwright/test";
import {eq} from "drizzle-orm";
import sharp from "sharp";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {families, items, people} from "../../src/server/db/schema";

const shots = process.env.E2E_EVIDENCE_DIR;
const picture = () => sharp({create: {width: 400, height: 400, channels: 3, background: "#9f2e38"}}).png().toBuffer();
test.use({reducedMotion: "reduce"});

async function shoot(page: Page, name: string) {
  if (!shots) return;
  mkdirSync(shots, {recursive: true});
  await page.screenshot({path: `${shots}/${test.info().project.name}-${name}.png`, fullPage: true});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

for (const locale of ["en", "es"] as const) {
  const {auth, lists, getIn} = locale === "en" ? en : es;
  let familyId: string;
  let ownerId: string;
  const connection = () => connectDatabase(process.env.DATABASE_URL!);
  async function stored() {
    const {db, close} = connection();
    try {
      return await runForFamily(db, familyId, tx => tx.select().from(items).where(eq(items.ownerId, ownerId)));
    } finally { await close(); }
  }
  test.describe(`${locale}: link-first adding`, () => {
    test.beforeEach(async ({page}) => {
      await page.goto(`/${locale}/start`);
      await page.getByLabel(auth.organizerInvite).fill(process.env.E2E_ORGANIZER_INVITE_CODE!);
      await page.getByLabel(auth.familyName).fill(`Link first ${randomUUID().slice(0, 8)}`);
      await page.getByLabel(auth.yourName).fill("Rosa");
      await page.getByLabel(auth.pin, {exact: true}).fill("4268");
      await page.getByLabel(auth.confirmPin).fill("4268");
      await page.getByRole("button", {name: auth.createFamily}).click();
      await page.getByRole("link", {name: auth.notNow}).click();
      await expect(page).not.toHaveURL(/face-id/);
      familyId = (await page.context().cookies()).find(c => c.name === "__Host-fge-session")!.value.split(".")[0];
      const {db, close} = connection();
      try {
        const [owner] = await runForFamily(db, familyId, tx => tx.select({id: people.id}).from(people).where(eq(people.familyId, familyId)));
        ownerId = owner.id;
      } finally { await close(); }
    });
    test.afterEach(async () => {
      if (!familyId) return;
      const {db, close} = connection();
      try { await runForFamily(db, familyId, tx => tx.delete(families).where(eq(families.id, familyId)).execute()); }
      finally { await close(); familyId = ""; }
    });

    test("empty and populated lists lead with links; text and optional photo save through the secondary path", async ({page}) => {
      await page.goto(`/${locale}/lists/${ownerId}`);
      const primary = page.getByRole("link", {name: lists.newLink, exact: true});
      const secondary = page.getByRole("link", {name: lists.enterYourself});
      await expect(primary).toBeVisible();
      await expect(secondary).toBeVisible();
      expect((await primary.boundingBox())!.y).toBeLessThan((await secondary.boundingBox())!.y);
      await shoot(page, `${locale}-empty-list-link-first`);
      await primary.click();
      await expect(page.getByRole("heading", {name: lists.newLink, exact: true})).toBeVisible();
      await expect(page.getByLabel(lists.url)).toHaveValue("");
      await expect(page.getByRole("link", {name: lists.enterYourself})).toBeVisible();
      await shoot(page, `${locale}-add-link-first`);
      await page.getByLabel(lists.url).fill("https://example.com/");
      await page.getByRole("button", {name: lists.saveItem, exact: true}).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/lists/${ownerId}$`));
      await expect(page.getByRole("article")).toHaveCount(1, {timeout: 40_000});
      expect((await stored())[0]).toMatchObject({kind: "link", url: "https://example.com/"});
      await page.getByRole("link", {name: lists.addSomething, exact: true}).click();
      await expect(page.getByLabel(lists.url)).toHaveValue("");
      await page.getByRole("link", {name: lists.enterYourself}).click();
      // Both pages have title and photo inputs; wait for the manual form to replace the link form.
      await expect(page.getByRole("heading", {name: lists.newNote, exact: true})).toBeVisible();
      await page.getByLabel(lists.title, {exact: true}).fill("Coffee gift card");
      await page.getByRole("button", {name: lists.saveItem, exact: true}).click();
      await expect(page.getByRole("article", {name: "Coffee gift card", exact: true})).toBeVisible();
      await page.getByRole("link", {name: lists.addSomething, exact: true}).click();
      await page.getByRole("link", {name: lists.enterYourself}).click();
      await expect(page.getByRole("heading", {name: lists.newNote, exact: true})).toBeVisible();
      await page.getByLabel(lists.title, {exact: true}).fill("Red scarf photo");
      await page.getByLabel(lists.photo, {exact: true}).setInputFiles({name: "scarf.png", mimeType: "image/png", buffer: await picture()});
      const preview = page.locator("form[data-item-form='page'] img");
      await expect(preview).toBeVisible();
      await expect.poll(() => preview.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
      await shoot(page, `${locale}-manual-with-photo`);
      await page.getByRole("button", {name: lists.saveItem, exact: true}).click();
      await expect(page.getByRole("article", {name: "Red scarf photo", exact: true})).toBeVisible();
      await page.reload();
      const photo = page.getByRole("article", {name: "Red scarf photo", exact: true}).locator("img");
      await expect(photo).toBeVisible();
      await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
      expect((await stored()).map(row => ({title: row.title, kind: row.kind}))).toEqual(expect.arrayContaining([
        {title: "Coffee gift card", kind: "note"}, {title: "Red scarf photo", kind: "photo"},
      ]));
      await shoot(page, `${locale}-saved-list-link-note-photo`);
    });

    test("onboarding opens on a link and saves it to the list", async ({page}) => {
      await page.goto(`/${locale}/welcome/list`);
      await expect(page.getByRole("heading", {name: getIn.add.title, exact: true})).toBeVisible();
      const field = page.getByLabel(getIn.paste.field);
      const secondary = page.getByRole("button", {name: getIn.paste.yourself, exact: true});
      await expect(field).toHaveValue("");
      await expect(secondary).toBeVisible();
      await expect(page.getByLabel(getIn.add.what)).toHaveCount(0);
      expect((await field.boundingBox())!.y).toBeLessThan((await secondary.boundingBox())!.y);
      await shoot(page, `${locale}-welcome-link-first`);
      await field.fill("https://example.com/");
      await expect(secondary).toHaveCount(0);
      await page.getByRole("button", {name: getIn.add.add, exact: true}).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/welcome/done$`));
      expect((await stored())[0]).toMatchObject({kind: "link", url: "https://example.com/"});
      await page.goto(`/${locale}/lists/${ownerId}`);
      await expect(page.getByRole("article")).toHaveCount(1, {timeout: 40_000});
      await shoot(page, `${locale}-welcome-link-saved`);
    });

    test("an unusable onboarding link can be cleared or replaced with manual text", async ({page}) => {
      await page.goto(`/${locale}/welcome/list`);
      const field = page.getByLabel(getIn.paste.field);
      await field.fill("not a link");
      await expect(page.locator('button[type="submit"]')).toBeDisabled();
      await page.getByRole("button", {name: getIn.paste.clear, exact: true}).click();
      await expect(page.getByRole("button", {name: getIn.paste.yourself, exact: true})).toBeVisible();
      // This hostname passes URL syntax but resolves to loopback: the real preview endpoint rejects it.
      await field.fill("https://127.0.0.1.nip.io/scarf");
      await expect(page.getByText(getIn.paste.failed, {exact: true})).toBeVisible({timeout: 40_000});
      await expect(page.getByRole("button", {name: getIn.paste.yourself, exact: true})).toBeVisible();
      await shoot(page, `${locale}-failed-link-manual-recovery`);
      await page.getByRole("button", {name: getIn.paste.yourself, exact: true}).click();
      await page.getByLabel(getIn.add.what).fill("Coffee gift card");
      await page.getByRole("button", {name: getIn.add.paste, exact: true}).click();
      await expect(field).toHaveValue("");
      await page.getByRole("button", {name: getIn.paste.yourself, exact: true}).click();
      await expect(page.getByLabel(getIn.add.what)).toHaveValue("Coffee gift card");
      await page.getByRole("button", {name: getIn.add.add, exact: true}).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/welcome/done$`));
      await page.goto(`/${locale}/lists/${ownerId}`);
      await expect(page.getByRole("article", {name: "Coffee gift card", exact: true})).toBeVisible();
      expect((await stored())[0]).toMatchObject({kind: "note", title: "Coffee gift card"});
      await shoot(page, `${locale}-welcome-manual-saved`);
    });

    test("onboarding keeps taking a photo secondary and can still be skipped", async ({page}) => {
      await page.goto(`/${locale}/welcome/list`);
      await page.getByRole("link", {name: getIn.add.later, exact: true}).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/welcome/done$`));
      expect(await stored()).toHaveLength(0);
      await page.goto(`/${locale}/welcome/list`);
      await page.getByRole("button", {name: getIn.paste.yourself, exact: true}).click();
      const chooser = page.waitForEvent("filechooser");
      await page.getByRole("button", {name: getIn.add.photo, exact: true}).click();
      await (await chooser).setFiles({name: "scarf.png", mimeType: "image/png", buffer: await picture()});
      await expect(page.getByRole("img", {name: getIn.add.photoAlt})).toBeVisible();
      await page.getByLabel(getIn.add.photoTitle).fill("Welcome scarf photo");
      await shoot(page, `${locale}-welcome-secondary-photo`);
      await page.getByRole("button", {name: getIn.add.add, exact: true}).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/welcome/done$`));
      await page.goto(`/${locale}/lists/${ownerId}`);
      const photo = page.getByRole("article", {name: "Welcome scarf photo", exact: true}).locator("img");
      await expect(photo).toBeVisible();
      await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
      expect((await stored())[0]).toMatchObject({kind: "photo", title: "Welcome scarf photo"});
      await shoot(page, `${locale}-welcome-photo-saved`);
    });
  });
}
