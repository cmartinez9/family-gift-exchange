import {expect, test, type Page} from "@playwright/test";
import {writeFile} from "node:fs/promises";
import {DURATION} from "../../src/components/ui/motion/easing";

const demo = (page: Page) => page.locator('[data-demo="reveal"]');
const stage = (page: Page) => demo(page).locator('[data-reveal]');
const gift = (page: Page) => demo(page).getByRole('button', {name: /^The knitted gift/});
const progress = (page: Page) => demo(page).getByRole('progressbar');

async function open(page: Page) {
  await page.goto('/dev/design');
  await gift(page).scrollIntoViewIfNeeded();
  // A rendered yarn path confirms the reveal has initialized after hydration.
  await expect(demo(page).locator('[data-yarn] path').first()).toHaveAttribute('d', /^M/, {timeout: 15_000});
}

test('a pointer hold stays attached to the unravelling stitches, pauses outside the gift, and resumes', async ({page}, info) => {
  test.setTimeout(60_000);
  const clockStart = new Date('2026-11-01T00:00:00Z');
  await page.clock.install({time: clockStart});
  await open(page);
  // Keep input intervals independent of browser-driver latency and slow animation frames.
  await page.clock.pauseAt(new Date(clockStart.getTime() + 60_000));
  await demo(page).screenshot({path: info.outputPath('01-resting-gift.png')});
  await demo(page).evaluate((host) => {
    const rows = host.querySelectorAll('.fge-kr');
    const yarn = host.querySelector<SVGPathElement>('[data-yarn] path')!;
    const svg = host.querySelector<SVGSVGElement>('.fge-gift svg')!;
    const samples: Array<{progress: number; tipX: number; frontierX: number; detached: number}> = [];
    Object.assign(window, {unravelConnection: samples});
    const sample = () => {
      const p = Number(host.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow'));
      const rowIndex = [...rows].findLastIndex((row) => row.querySelector('[data-gone="true"]'));
      const pulled = rowIndex < 0 ? [] : [...rows[rowIndex].querySelectorAll<SVGPathElement>('[data-gone="true"]')];
      const remaining = rowIndex < 0 ? [] : [...rows[rowIndex].querySelectorAll<SVGPathElement>('[data-gone="false"]')];
      if (p > 0 && p < 100 && pulled.length && remaining.length) {
        const fromRight = rowIndex % 2 === 0;
        const frontier = (fromRight ? pulled[0] : pulled.at(-1)!).getBBox();
        const frontierX = new DOMPoint(frontier.x + frontier.width / 2, 0).matrixTransform(svg.getScreenCTM()!).x;
        const tipX = yarn.getPointAtLength(0).matrixTransform(yarn.getScreenCTM()!).x;
        samples.push({progress: p, tipX, frontierX, detached: fromRight ? tipX - frontierX : frontierX - tipX});
      }
      if (p < 100) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  const box = (await gift(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.clock.runFor(550);
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await expect(stage(page)).toHaveAttribute('data-reveal', 'paused');
  const paused = await progress(page).getAttribute('aria-valuenow');
  const removed = await demo(page).locator('.fge-ks[data-gone="true"]').count();
  await page.clock.runFor(450);
  await expect(progress(page)).toHaveAttribute('aria-valuenow', paused!);
  expect(await demo(page).locator('.fge-ks[data-gone="true"]').count()).toBe(removed);
  const connection = await page.evaluate(() => (window as unknown as {unravelConnection: Array<{detached: number}>}).unravelConnection);
  await writeFile(info.outputPath('strand-connection.json'), JSON.stringify(connection, null, 2));
  expect(connection.length).toBeGreaterThan(0);
  expect(Math.max(...connection.map(({detached}) => detached))).toBeLessThan(6);
  await info.attach('early-strand-connection', {body: JSON.stringify(connection), contentType: 'application/json'});
  await demo(page).screenshot({path: info.outputPath('02-released-outside-gift.png')});
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.clock.runFor(2500);
  await expect(stage(page)).toHaveAttribute('data-reveal', /watching|revealed/, {timeout: 4000});
  await page.mouse.up();
  await page.clock.resume();
  await expect(stage(page)).toHaveAttribute('data-reveal', 'revealed', {timeout: 5000});
  await demo(page).getByRole('button', {name: "See Beto's list"}).click();
  await expect(page.getByText("In the app this opens Beto's list.")).toBeVisible();
  await demo(page).screenshot({path: info.outputPath('03-resumed-reveal.png')});
});

for (const key of ['Space', 'Enter']) {
  test(`${key} stops when Tab moves focus away, and resumes`, async ({page}, info) => {
    await open(page);
    await gift(page).focus();
    await page.keyboard.down(key);
    await expect.poll(async () => Number(await progress(page).getAttribute('aria-valuenow'))).toBeGreaterThan(10);
    await page.keyboard.press('Tab');
    await page.keyboard.up(key);
    await expect(stage(page)).toHaveAttribute('data-reveal', 'paused');
    const tabPaused = await progress(page).getAttribute('aria-valuenow');
    await page.waitForTimeout(500);
    await expect(progress(page)).toHaveAttribute('aria-valuenow', tabPaused!);
    await demo(page).screenshot({path: info.outputPath(`${key}-focus-loss-paused.png`)});
    await gift(page).focus();
    await page.keyboard.down(key);
    await expect(progress(page)).toHaveAttribute('aria-valuenow', '100', {timeout: 4000});
    await page.keyboard.up(key);
    await expect(stage(page)).toHaveAttribute('data-reveal', 'revealed', {timeout: 5000});
  });
}

test('tap keeps knitting aligned through a phone resize, casts off at the last stitch, and stays pine after growth', async ({page}, info) => {
  const now = Date.now();
  await page.clock.install({time: now});
  await open(page);
  await page.clock.pauseAt(now + 60_000);
  await demo(page).evaluate((host) => {
    const yarn = host.querySelector<SVGPathElement>('[data-yarn] path')!;
    const stitches = [...host.querySelectorAll<SVGPathElement>('.fge-nm')];
    const svg = stitches[0].ownerSVGElement!;
    const stage = host.querySelector<HTMLElement>('[data-reveal]')!;
    const samples: Array<{width: number; shown: number; distance: number}> = [];
    const record = {samples, cast: null as null | {distance: number; clip: unknown}};
    Object.assign(window, {unravelKnitting: record});
    const point = (stitch: SVGPathElement) => {
      const box = stitch.getBBox();
      return new DOMPoint(box.x + box.width / 2, box.y + box.height / 2).matrixTransform(svg.getScreenCTM()!);
    };
    // Observe rendered yarn updates so the final needle is recorded in its cast-off frame.
    const observer = new MutationObserver(() => {
      const shown = stitches.filter((stitch) => stitch.getAttribute('data-on') === 'true').length;
      const tip = yarn.getPointAtLength(0).matrixTransform(yarn.getScreenCTM()!);
      if (stage.dataset.reveal === 'watching' && shown > 0 && shown < stitches.length) {
        const a = point(stitches[shown - 1]), b = point(stitches[shown]);
        const dx = b.x - a.x, dy = b.y - a.y;
        const t = Math.max(0, Math.min(1, ((tip.x - a.x) * dx + (tip.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
        samples.push({width: stage.clientWidth, shown, distance: Math.hypot(tip.x - a.x - t * dx, tip.y - a.y - t * dy)});
      }
      if (shown === stitches.length) {
        const last = point(stitches.at(-1)!);
        record.cast = {distance: Math.hypot(tip.x - last.x, tip.y - last.y),
          clip: host.querySelector('[data-pine]')!.getAnimations().map((animation) => (animation.effect as KeyframeEffect).getKeyframes())};
        observer.disconnect();
      }
    });
    observer.observe(yarn, {attributes: true, attributeFilter: ['d']});
  });
  await demo(page).getByRole('button', {name: 'Or tap here to open it'}).click();
  await page.clock.runFor(DURATION.unravelTap);
  await expect.poll(async () => {
    await page.clock.runFor(80);
    return demo(page).locator('.fge-nm[data-on="true"]').count();
  }).toBeGreaterThan(10);
  await expect(stage(page)).toHaveAttribute('data-reveal', 'watching', {timeout: 3000});
  await page.setViewportSize({width: 260, height: 844});
  // Keep the knitting clock still until the browser has delivered the resize.
  await stage(page).evaluate((host) => new Promise<void>((resolve) => {
    const observer = new ResizeObserver(() => {
      if (host.clientWidth > 260) return;
      observer.disconnect();
      resolve();
    });
    observer.observe(host);
  }));
  await page.clock.runFor(80);
  await demo(page).screenshot({path: info.outputPath('04-knitting-after-resize.png')});
  await page.clock.resume();
  await expect(stage(page)).toHaveAttribute('data-reveal', 'revealed', {timeout: 5000});
  const knitting = await page.evaluate(() => (window as unknown as {unravelKnitting: {samples: Array<{width: number; distance: number}>; cast: {distance: number}}}).unravelKnitting);
  await writeFile(info.outputPath('rendered-needle-and-cast-off.json'), JSON.stringify(knitting, null, 2));
  const resized = knitting.samples.filter(({width}) => width <= 260);
  expect(resized.length).toBeGreaterThan(2);
  expect(Math.max(...resized.map(({distance}) => distance))).toBeLessThan(2);
  expect(knitting.cast.distance).toBeLessThan(2);
  await info.attach('rendered-needle-and-cast-off', {body: JSON.stringify(knitting), contentType: 'application/json'});
  await expect(demo(page).locator('[data-reveal-next]')).toHaveCSS('opacity', '1');
  await expect(demo(page).locator('[data-pine]')).toHaveCSS('clip-path', 'none');
  await page.setViewportSize({width: 844, height: 1600});
  await stage(page).evaluate((element) => { element.style.minHeight = '1600px'; });
  await expect(stage(page)).toHaveCSS('height', '1600px');
  await expect(demo(page).locator('[data-pine]')).toHaveCSS('opacity', '1');
  await expect(demo(page).locator('[data-pine]')).toHaveCSS('clip-path', 'none');
  await demo(page).screenshot({path: info.outputPath('05-pine-covers-enlarged-stage.png')});
});

test('reduced motion opens instantly by tap, Space, Enter, and pointer with fully opaque pine', async ({page}, info) => {
  await page.emulateMedia({reducedMotion: 'reduce'});
  await open(page);
  for (const input of ['tap', 'Space', 'Enter', 'pointer']) {
    if (input === 'tap') await demo(page).getByRole('button', {name: 'Or tap here to open it'}).click();
    else if (input === 'pointer') await gift(page).click();
    else {
      await gift(page).focus();
      await page.keyboard.press(input);
    }
    await expect(stage(page)).toHaveAttribute('data-reveal', 'revealed');
    await expect(progress(page)).toHaveAttribute('aria-valuenow', '100');
    await expect(demo(page).locator('[data-pine]')).toHaveCSS('opacity', '1');
    await expect(demo(page).locator('[data-pine]')).toHaveCSS('clip-path', 'none');
    await expect(demo(page).locator('[data-reveal-next]')).toHaveCSS('opacity', '1');
    expect(await demo(page).locator('.fge-nm[data-on="false"]').count()).toBe(0);
    expect(await demo(page).locator('[data-pine]').evaluate((element) => element.getAnimations().length)).toBe(0);
    await demo(page).screenshot({path: info.outputPath(`06-reduced-${input}.png`)});
    await page.getByRole('button', {name: 'Wrap the gift again'}).click();
  }
});
