import AxeBuilder from "@axe-core/playwright";
import {expect, test} from "@playwright/test";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};

for (const locale of ["en", "es"] as const) {
  test(`shows the installation steps and serves an installable app in ${locale}`, async ({page, request, browserName}) => {
    const guide = (locale === "en" ? en : es).homeScreenGuide;
    await page.goto(`/${locale}`);
    const helper = page.getByText(locale === "en"
      ? "Put this on your home screen? Show me how"
      : "¿Quieres poner la aplicación en tu pantalla de inicio? Ver cómo");
    await helper.click();
    // The steps start with the phone in hand, and the other phone's steps are one tap away.
    const iphone = page.getByRole("heading", {name: locale === "en" ? "On your iPhone" : "En tu iPhone"});
    const android = page.getByRole("heading", {name: locale === "en" ? "On your Android phone" : "En tu teléfono Android"});
    const [own, other] = browserName === "chromium" ? [android, iphone] : [iphone, android];
    await expect(own).toBeVisible();
    const demo = page.getByRole("dialog").getByRole("img", {name: browserName === "chromium" ? guide.demoAndroid : guide.demoIphone, exact: true});
    await expect(demo).toBeVisible();
    const finger = demo.locator(".fge-hs-finger");
    await expect(finger).toHaveCSS("transition-property", "transform, opacity");
    await expect(finger).toHaveCSS("transition-duration", "0.56s, 0.2s");
    await expect(finger).toHaveCSS("transition-timing-function", "cubic-bezier(0.32, 0.72, 0, 1), cubic-bezier(0.2, 0.8, 0.2, 1)");
    await page.getByRole("button", {name: guide.pause, exact: true}).click();
    const steps = browserName === "chromium"
      ? [guide.androidStep1, guide.androidStep2, guide.androidStep3]
      : [guide.iphoneStep1, guide.iphoneStep2, guide.iphoneStep3];
    for (const [index, instruction] of steps.entries()) {
      await page.getByRole("button", {name: guide.showStep.replace("{step}", String(index + 1)), exact: true}).click();
      await expect(page.getByRole("list", {name: guide.steps}).locator('[aria-current="step"]')).toHaveText(instruction);
    }
    const guideIconSource = await demo.locator("image").first().getAttribute("href");
    expect(await page.evaluate(async (source) => {
      const image = new Image();
      image.src = source!;
      await image.decode();
      return image.naturalWidth;
    }, guideIconSource)).toBe(192);
    expect((await new AxeBuilder({page}).analyze()).violations).toEqual([]);
    await page.getByRole("button", {name: locale === "en" ? /^I have an (iPhone|Android phone)$/ : /^Tengo un (iPhone|teléfono Android)$/}).click();
    await expect(other).toBeVisible();
    await expect(page.getByRole("dialog").getByRole("img", {name: browserName === "chromium" ? guide.demoIphone : guide.demoAndroid, exact: true})).toBeVisible();
    await expect(page.getByRole("list", {name: guide.steps}).locator('[aria-current="step"]'))
      .toHaveText(browserName === "chromium" ? guide.iphoneStep1 : guide.androidStep1);
    await page.getByRole("button", {name: locale === "en" ? "Got it" : "Entendido"}).click();
    await expect(page.getByRole("dialog")).toBeHidden();

    const manifestPaths = await page.locator('link[rel="manifest"]').evaluateAll((links) => links.map((link) => link.getAttribute("href")));
    expect([...new Set(manifestPaths)]).toEqual([`/${locale}/install.webmanifest`]);
    const response = await request.get(manifestPaths[0]!);
    expect(response.headers()["content-type"]).toBe("application/manifest+json");
    const manifest = await response.json();
    expect(manifest).toMatchObject({id: "/", start_url: `/${locale}`, scope: "/", display: "standalone", lang: locale});
    expect(guideIconSource).toBe(manifest.icons.find((entry: {sizes: string}) => entry.sizes === "192x192").src);
    const icon = await request.get(manifest.icons.find((entry: {sizes: string}) => entry.sizes === "512x512").src);
    expect(icon.headers()["content-type"]).toBe("image/png");
    await expect.poll(() => page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return registration?.active?.scriptURL;
    })).toMatch(/\/sw\.js$/);
  });
}
