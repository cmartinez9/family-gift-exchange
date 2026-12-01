import {expect, type Page} from "@playwright/test";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {typePin} from "./pin-pad";

type Language = "en" | "es";
const words = (language: Language) => (language === "en" ? en : es);

/** The owner's organizer invitation code for the test server. */
export const organizerInvite = () => process.env.E2E_ORGANIZER_INVITE_CODE ?? process.env.ORGANIZER_INVITE_CODE!;

/** The first step of starting a family: the invitation code, then Continue. */
export async function enterInvite(page: Page, invite = organizerInvite(), language: Language = "en") {
  const t = words(language).auth;
  await page.getByLabel(t.organizerInvite, {exact: true}).fill(invite);
  await page.getByRole("button", {name: t.continue, exact: true}).click();
}

/** The second step: the family's name and yours, then Continue. Ends on "Make a 4-digit PIN". */
export async function enterNames(page: Page, familyName: string, name: string, language: Language = "en") {
  const t = words(language);
  await expect(page.getByRole("heading", {name: t.auth.familyStepTitle, exact: true})).toBeVisible();
  await page.getByLabel(t.auth.familyName, {exact: true}).fill(familyName);
  await page.getByLabel(t.auth.yourName, {exact: true}).fill(name);
  await page.getByRole("button", {name: t.auth.continue, exact: true}).click();
  await expect(page.getByRole("heading", {name: t.getIn.pin.makeTitle, exact: true})).toBeVisible();
}

/**
 * Starts a family the way an organizer does: the invitation code, the family's name and yours, then the
 * PIN on the keypad and once more. Ends on "Use Face ID next time?" and returns the new family's id.
 */
export async function startFamily(page: Page, {familyName, name, pin, language = "en", invite = organizerInvite()}: {
  familyName: string; name: string; pin: string; language?: Language; invite?: string;
}) {
  const t = words(language);
  await page.goto(`/${language}/start`);
  await enterInvite(page, invite, language);
  await enterNames(page, familyName, name, language);
  await typePin(page, pin);
  await expect(page.getByRole("heading", {name: t.getIn.pin.againTitle, exact: true})).toBeVisible();
  await typePin(page, pin);
  // Creating the family includes a server action and a redirect, which can outlast an assertion on CI WebKit.
  await page.waitForURL(`/${language}/face-id?setup=1`);
  await expect(page.getByRole("heading", {name: t.getIn.face.title, exact: true})).toBeVisible();
  const session = (await page.context().cookies()).find(({name: cookie}) => cookie === "__Host-fge-session");
  expect(session, "creating the family signs the organizer in").toBeTruthy();
  return session!.value.split(".")[0];
}
