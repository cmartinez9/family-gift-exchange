import {randomUUID} from "node:crypto";
import {expect, test, type Page} from "@playwright/test";
import {and, eq} from "drizzle-orm";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};
import {issueKey, redeemKey} from "../../src/server/auth/access";
import {createFamily, saveMember} from "../../src/server/auth/families";
import {digest, findViewer, parseSession, secret} from "../../src/server/auth/session";
import {connectDatabase, runForFamily} from "../../src/server/db/database";
import {families, people} from "../../src/server/db/schema";
import {requireIssuedKey} from "../helpers/issued-key";
import {settled, signInWithPin, signOut, typePin} from "../helpers/pin-pad";

type Language = "en" | "es";
const words = (language: Language) => language === "es" ? es : en;
const device = () => ({hash: digest(secret()), kind: "iphone" as const, network: null});
test.use({viewport: {width: 390, height: 844}, reducedMotion: "reduce"});

async function fixture(origin: string, reset = false) {
  const {db, close} = connectDatabase(process.env.DATABASE_URL!);
  const familyId = randomUUID();
  const pepper = process.env.E2E_AUTH_SECRET ?? process.env.AUTH_SECRET!;
  const tx = <T>(action: Parameters<typeof runForFamily<T>>[2]) => runForFamily(db, familyId, action);
  try {
    const organizer = await tx((t) => createFamily(t, {
      familyId, familyName: "PIN practice family", displayName: "Robin", language: "en", pin: "4268", pepper, device: device(), now: new Date(),
    }));
    const viewer = (await tx((t) => findViewer(t, parseSession(organizer.cookie)!)))!;
    await tx((t) => saveMember(t, viewer, null, {name: "Marta", language: "en", helperId: null, householdId: null}));
    const [member] = await tx((t) => t.select({id: people.id}).from(people).where(and(eq(people.familyId, familyId), eq(people.displayName, "Marta"))));
    let key = requireIssuedKey(await tx((t) => issueKey(t, viewer, member.id, "share", pepper, new Date())));
    if (reset) {
      await tx((t) => redeemKey(t, {
        familyId, value: key.token, typed: false, pepper, pin: "4268", confirmation: "4268", device: device(), currentViewer: null, now: new Date(),
      }));
      key = requireIssuedKey(await tx((t) => issueKey(t, viewer, member.id, "reset", pepper, new Date())));
    }
    return {familyId, code: key.code, key: `${origin}/en/key/${familyId}~${key.token}`};
  } finally { await close(); }
}

async function remove(familyId: string) {
  const {db, close} = connectDatabase(process.env.DATABASE_URL!);
  try { await runForFamily(db, familyId, (t) => t.delete(families).where(eq(families.id, familyId)).execute()); }
  finally { await close(); }
}

async function shot(page: Page, name: string) {
  await settled(page);
  const path = test.info().outputPath(`${name}.png`);
  await page.screenshot({path, fullPage: true});
  await test.info().attach(name, {path, contentType: "image/png"});
}

async function begin(page: Page, key: string, language: Language) {
  const t = words(language).getIn;
  await page.goto(key.replace("/en/key/", `/${language}/key/`));
  await page.getByRole("button", {name: t.hello.yes, exact: true}).click();
  await expect(page.getByRole("heading", {name: t.pin.makeTitle, exact: true})).toBeVisible();
  await expect(page.getByText(t.pin.hint, {exact: true})).toBeVisible();
}

async function saveAndReturn(page: Page, familyId: string, pin: string, language: Language) {
  const t = words(language).getIn;
  await typePin(page, pin);
  await expect(page.getByRole("heading", {name: t.pin.againTitle, exact: true})).toBeVisible();
  await shot(page, `accepted-${pin}-${language}`);
  await typePin(page, pin);
  await expect(page.getByRole("heading", {name: t.face.title, exact: true})).toBeVisible();
  await signOut(page, language);
  await signInWithPin(page, familyId, "Marta", pin, language);
  await expect(page.getByRole("heading", {name: "Marta", exact: true})).toBeVisible();
  await shot(page, `signed-in-${pin}-${language}`);
}

for (const [pin, language] of [["1225", "en"], ["2512", "es"], ["0412", "en"], ["0229", "es"], ["1900", "en"], ["1958", "es"], ["2026", "en"], ["2099", "es"]] as const) {
  test(`member saves ${pin} in ${language} and signs back in`, async ({page, baseURL}) => {
    const f = await fixture(new URL(baseURL!).origin);
    try {
      await begin(page, f.key, language);
      await saveAndReturn(page, f.familyId, pin, language);
    } finally { await remove(f.familyId); }
  });
}

for (const language of ["en", "es"] as const) {
  test(`keypad preserves pattern, length and mismatch guards in ${language}`, async ({page, baseURL}) => {
    const f = await fixture(new URL(baseURL!).origin);
    const t = words(language).getIn;
    try {
      await begin(page, f.key, language);
      for (const pin of ["1111", "1212", "1234", "9876", "2580", "0852", "6969"]) {
        await typePin(page, pin[0]);
        await expect(page.getByRole("alert").filter({hasText: t.pin.easy})).toHaveCount(0);
        await typePin(page, pin.slice(1));
        await expect(page.getByRole("alert").filter({hasText: t.pin.easy})).toBeVisible();
        await expect(page.getByRole("heading", {name: t.pin.makeTitle, exact: true})).toBeVisible();
      }
      await shot(page, `easy-pattern-refused-${language}`);
      await typePin(page, "122");
      await expect(page.getByRole("img", {name: t.pin.slots.replace("{count}", "3")})).toBeVisible();
      await expect(page.getByRole("heading", {name: t.pin.makeTitle, exact: true})).toBeVisible();
      await typePin(page, "5");
      await expect(page.getByRole("heading", {name: t.pin.againTitle, exact: true})).toBeVisible();
      await typePin(page, "2512");
      await expect(page.getByRole("alert").filter({hasText: t.pin.mismatch})).toBeVisible();
      await expect(page.getByRole("heading", {name: t.pin.makeTitle, exact: true})).toBeVisible();
      await shot(page, `mismatch-refused-${language}`);
      await saveAndReturn(page, f.familyId, "1225", language);
    } finally { await remove(f.familyId); }
  });
}

for (const [pin, language] of [["1987", "en"], ["1225", "es"]] as const) {
  test(`organizer form keeps guards then creates a family with ${pin} in ${language}`, async ({page}) => {
    const t = words(language).auth;
    let familyId: string | undefined;
    try {
      await page.goto(`/${language}/start`);
      async function fillDetails() {
        await page.getByLabel(t.organizerInvite).fill(process.env.E2E_ORGANIZER_INVITE_CODE ?? process.env.ORGANIZER_INVITE_CODE!);
        await page.getByLabel(t.familyName, {exact: true}).fill("PIN practice family");
        await page.getByLabel(t.yourName, {exact: true}).fill("Robin");
      }
      const first = page.getByLabel(t.pin, {exact: true});
      const confirmation = page.getByLabel(t.confirmPin, {exact: true});
      const submit = page.getByRole("button", {name: t.createFamily, exact: true});
      async function submitChoice(value: string, repeated = value) {
        // React resets uncontrolled fields after the action, including a refused choice.
        await fillDetails();
        await first.fill(value);
        await confirmation.fill(repeated);
        const response = page.waitForResponse((reply) => reply.request().method() === "POST" && new URL(reply.url()).pathname === `/${language}/start`);
        await submit.click();
        await response;
      }
      await fillDetails();
      await expect(page.getByText(t.makePin, {exact: true})).toBeVisible();
      for (const invalid of ["123", "abcd"]) {
        await first.fill(invalid);
        await confirmation.fill(invalid);
        await submit.click();
        expect(await first.evaluate((input: HTMLInputElement) => input.validity.patternMismatch)).toBe(true);
        await expect(page).toHaveURL(new RegExp(`/${language}/start$`));
      }
      // Exercise the server guard too, as a client can bypass HTML validation.
      for (const input of [first, confirmation]) {
        await input.evaluate((element) => {
          element.removeAttribute("pattern");
          element.removeAttribute("maxlength");
        });
      }
      for (const invalid of ["123", "12345", "abcd"]) {
        await submitChoice(invalid);
        await expect(page.getByRole("main").getByRole("alert")).toContainText(t.feedback.pinLength);
        await expect(submit).toBeEnabled();
      }
      await shot(page, `organizer-length-refused-${language}`);
      for (const invalid of ["1111", "1212", "1234", "9876", "2580", "0852", "6969"]) {
        await submitChoice(invalid);
        await expect(page.getByRole("main").getByRole("alert")).toContainText(t.feedback.pinPattern);
        await expect(submit).toBeEnabled();
      }
      await submitChoice("1225", "2512");
      await expect(page.getByRole("main").getByRole("alert")).toContainText(t.feedback.pinMatch);
      await expect(submit).toBeEnabled();
      await shot(page, `organizer-guards-${language}`);
      await submitChoice(pin);
      await expect(page.getByRole("heading", {name: words(language).getIn.face.title, exact: true})).toBeVisible();
      familyId = (await page.context().cookies()).find(({name}) => name === "__Host-fge-session")!.value.split(".")[0];
      await signOut(page, language);
      await signInWithPin(page, familyId, "Robin", pin, language);
      await expect(page.getByRole("heading", {name: "Robin", exact: true})).toBeVisible();
      await shot(page, `organizer-signed-in-${pin}-${language}`);
    } finally { if (familyId) await remove(familyId); }
  });
}

for (const language of ["en", "es"] as const) {
  test(`replacement key shows no onboarding steps, saves a date PIN and signs back in in ${language}`, async ({page, baseURL}) => {
    const f = await fixture(new URL(baseURL!).origin, true);
    const t = words(language).getIn;
    // Marta joined long ago: her new key only replaces the PIN, so there is no "Step 1 of 4" to show her
    const progress = page.getByText(t.steps.progress.replace("{step}", "1").replace("{total}", "4"));
    try {
      await page.goto(f.key.replace("/en/key/", `/${language}/key/`));
      await expect(page.getByRole("heading", {name: t.hello.title, exact: true})).toBeVisible();
      await expect(progress).toHaveCount(0);
      await page.getByRole("button", {name: t.hello.yes, exact: true}).click();
      await expect(page.getByRole("heading", {name: t.pin.makeTitle, exact: true})).toBeVisible();
      await expect(progress).toHaveCount(0);
      await shot(page, `replacement-key-pin-${language}`);
      await saveAndReturn(page, f.familyId, "2512", language);
    } finally { await remove(f.familyId); }
  });
}

test("a first key still shows onboarding's first step", async ({page, baseURL}) => {
  const f = await fixture(new URL(baseURL!).origin);
  try {
    await begin(page, f.key, "en");
    await expect(page.getByText(en.getIn.steps.progress.replace("{step}", "1").replace("{total}", "4"))).toBeVisible();
  } finally { await remove(f.familyId); }
});

for (const language of ["en", "es"] as const) {
  test(`a typed replacement code keeps onboarding hidden through helping and PIN confirmation in ${language}`, async ({page, baseURL}) => {
    const f = await fixture(new URL(baseURL!).origin, true);
    const t = words(language);
    const progress = page.getByText(t.getIn.steps.progress.replace("{step}", "1").replace("{total}", "4"));
    try {
      await page.goto(`/${language}/sign-in?family=${f.familyId}&join=1`);
      await page.getByLabel(t.auth.keyCode).fill(f.code);
      await page.getByRole("button", {name: t.auth.checkCode, exact: true}).click();
      await expect(page.getByRole("heading", {name: t.getIn.hello.title, exact: true})).toBeVisible();
      await expect(progress).toHaveCount(0);
      await page.getByRole("button", {name: t.getIn.hello.helping.replace("{name}", "Marta"), exact: true}).click();
      await expect(page.getByRole("heading", {name: t.helping.keyTitle.replace("{name}", "Marta")})).toBeVisible();
      await expect(progress).toHaveCount(0);
      await page.getByRole("button", {name: new RegExp(`^${t.helping.hereTitle.replace("{name}", "Marta")}`)}).click();
      await expect(page.getByRole("heading", {name: `${t.helping.handTitle} Marta`})).toBeVisible();
      await expect(progress).toHaveCount(0);
      await shot(page, `replacement-code-helper-${language}`);
      await page.getByRole("button", {name: t.helping.handReady.replace("{name}", "Marta"), exact: true}).click();
      await expect(page.getByRole("heading", {name: t.getIn.pin.makeTitle, exact: true})).toBeVisible();
      await expect(progress).toHaveCount(0);
      await typePin(page, "2512");
      await expect(page.getByRole("heading", {name: t.getIn.pin.againTitle, exact: true})).toBeVisible();
      await expect(progress).toHaveCount(0);
      await shot(page, `replacement-code-confirm-${language}`);
      await typePin(page, "2512");
      await expect(page.getByRole("heading", {name: t.getIn.face.title, exact: true})).toBeVisible();
      await signOut(page, language);
      await signInWithPin(page, f.familyId, "Marta", "2512", language);
      await expect(page.getByRole("heading", {name: "Marta", exact: true})).toBeVisible();
    } finally { await remove(f.familyId); }
  });
}

test("Face ID account recovery saves a year PIN and signs back in", async ({page, browserName}) => {
  test.skip(browserName !== "chromium", "Chromium provides a virtual platform authenticator");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {options: {
    protocol: "ctap2", transport: "internal", hasResidentKey: true,
    hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true,
  }});
  let familyId: string | undefined;
  try {
    await page.goto("/en/start");
    await page.getByLabel(en.auth.organizerInvite).fill(process.env.E2E_ORGANIZER_INVITE_CODE ?? process.env.ORGANIZER_INVITE_CODE!);
    await page.getByLabel(en.auth.familyName, {exact: true}).fill("PIN recovery family");
    await page.getByLabel(en.auth.yourName, {exact: true}).fill("Robin");
    await page.getByLabel(en.auth.pin, {exact: true}).fill("4268");
    await page.getByLabel(en.auth.confirmPin, {exact: true}).fill("4268");
    await page.getByRole("button", {name: en.auth.createFamily, exact: true}).click();
    await expect(page.getByRole("heading", {name: en.getIn.face.title, exact: true})).toBeVisible();
    familyId = (await page.context().cookies()).find(({name}) => name === "__Host-fge-session")!.value.split(".")[0];
    await page.getByRole("button", {name: en.getIn.face.yes, exact: true}).click();
    await page.waitForURL((url) => !url.pathname.endsWith("/face-id"));
    await signOut(page);
    await page.goto("/en");
    await page.getByRole("button", {name: en.auth.signInFaceId, exact: true}).click();
    await expect(page.getByRole("heading", {name: "Robin", exact: true})).toBeVisible();
    await page.getByRole("link", {name: en.getIn.you.newPinGo, exact: true}).click();
    await typePin(page, "1987");
    await expect(page.getByRole("heading", {name: en.getIn.pin.againTitle, exact: true})).toBeVisible();
    await typePin(page, "1987");
    await expect(page.getByRole("heading", {name: "Robin", exact: true})).toBeVisible();
    await signOut(page);
    await signInWithPin(page, familyId, "Robin", "1987");
    await expect(page.getByRole("heading", {name: "Robin", exact: true})).toBeVisible();
    await shot(page, "changed-year-pin-signed-in");
  } finally {
    await cdp.detach();
    if (familyId) await remove(familyId);
  }
});


test("borrowed-phone setup saves a date PIN usable on the member's own phone", async ({page, browser, baseURL}) => {
  const f = await fixture(new URL(baseURL!).origin);
  const other = await browser.newContext({ignoreHTTPSErrors: true});
  try {
    await signInWithPin(page, f.familyId, "Robin", "4268");
    await expect(page.getByRole("heading", {name: "Robin", exact: true})).toBeVisible();
    await page.goto(f.key);
    await page.getByRole("button", {name: new RegExp(`^${en.helping.hereTitle.replace("{name}", "Marta")}`)}).click();
    await page.getByRole("button", {name: en.helping.handReady.replace("{name}", "Marta"), exact: true}).click();
    await expect(page.getByRole("heading", {name: en.getIn.pin.makeTitle, exact: true})).toBeVisible();
    await typePin(page, "1225");
    await expect(page.getByRole("heading", {name: en.getIn.pin.againTitle, exact: true})).toBeVisible();
    await typePin(page, "1225");
    await expect(page).toHaveURL(/\/en\/welcome\/borrowed$/);
    await shot(page, "borrowed-date-pin-saved");
    const ownPhone = await other.newPage();
    await signInWithPin(ownPhone, f.familyId, "Marta", "1225");
    await expect(ownPhone.getByRole("heading", {name: "Marta", exact: true})).toBeVisible();
    await shot(ownPhone, "borrowed-date-pin-own-phone-sign-in");
  } finally {
    await other.close();
    await remove(f.familyId);
  }
});
