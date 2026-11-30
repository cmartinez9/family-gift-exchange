import {expect, test, type Page} from "@playwright/test";

const demo = (page: Page) => page.locator('[data-demo="reveal"]');
const stage = (page: Page) => demo(page).locator('[data-reveal]');
const gift = (page: Page) => demo(page).getByRole('button', {name: /^The knitted gift/});
const progress = (page: Page) => demo(page).getByRole('progressbar');

async function open(page: Page) {
  await page.goto('/dev/design');
  await gift(page).scrollIntoViewIfNeeded();
  await page.waitForLoadState('networkidle');
}

test.use({headless: false});
test.skip(!process.env.E2E_NATIVE_FOCUS, 'Set E2E_NATIVE_FOCUS=1 on a visible desktop to exercise native window focus.');

test.describe('native window focus', () => {

  async function nativeFocus(page: Page) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setFocusEmulationEnabled', {enabled: false});
    await page.bringToFront();
    await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true);
  }

  for (const key of ['Space', 'Enter']) {
    test(`${key} stops on native window blur, then resumes after key release in another tab`, async ({page, context, browserName}, info) => {
      test.skip(browserName !== 'chromium', 'WebKit automation retains window focus; native blur is exercised in headed Chromium.');
      await open(page);
      await nativeFocus(page);
      await gift(page).focus();
      await page.keyboard.down(key);
      await expect.poll(async () => Number(await progress(page).getAttribute('aria-valuenow'))).toBeGreaterThan(10);
      const other = await context.newPage();
      await nativeFocus(other);
      await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(false);
      await other.keyboard.up(key);
      await expect(stage(page)).toHaveAttribute('data-reveal', 'paused');
      const paused = await progress(page).getAttribute('aria-valuenow');
      await page.waitForTimeout(300);
      await page.bringToFront();
      await page.waitForTimeout(300);
      await expect(progress(page)).toHaveAttribute('aria-valuenow', paused!);
      await demo(page).screenshot({path: info.outputPath(`${key}-native-window-blur-paused.png`)});
      await other.close();
      // Key state is tracked per Playwright page; the physical release happened in the other tab.
      await page.keyboard.up(key);
      await gift(page).focus();
      await page.keyboard.down(key);
      await expect(progress(page)).toHaveAttribute('aria-valuenow', '100', {timeout: 4000});
      await page.keyboard.up(key);
      await expect(stage(page)).toHaveAttribute('data-reveal', 'revealed', {timeout: 5000});
    });
  }

  test('the automatic tap continues through native window blur', async ({page, context, browserName}, info) => {
    test.skip(browserName !== 'chromium', 'WebKit automation retains window focus; native blur is exercised in headed Chromium.');
    await open(page);
    await nativeFocus(page);
    await demo(page).getByRole('button', {name: 'Or tap here to open it'}).click();
    await page.waitForTimeout(350);
    const before = Number(await progress(page).getAttribute('aria-valuenow'));
    const other = await context.newPage();
    await nativeFocus(other);
    await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(false);
    await page.waitForTimeout(400);
    await page.bringToFront();
    await expect.poll(async () => Number(await progress(page).getAttribute('aria-valuenow'))).toBeGreaterThan(before);
    await expect(stage(page)).toHaveAttribute('data-reveal', 'revealed', {timeout: 5000});
    await expect(demo(page).locator('[data-reveal-next]')).toHaveCSS('opacity', '1');
    await demo(page).screenshot({path: info.outputPath('automatic-tap-after-native-window-blur.png')});
    await other.close();
  });
});

