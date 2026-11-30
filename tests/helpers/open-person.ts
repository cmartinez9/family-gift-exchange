import {expect, type Page} from "@playwright/test";

export async function openPerson(page: Page) {
  const heading = page.getByRole("heading", {level: 1, name: /^(You’re giving to|Le regalas a) /});
  const opener = page.getByRole("button", {name: /^(Open your person|Or tap here to open it|Descubrir a tu persona|O toca aquí para abrirlo)$/});
  await expect(heading.or(opener)).toBeVisible();
  if (!await heading.isVisible()) {
    const firstReveal = await page.getByRole("button", {name: /^(Or tap here to open it|O toca aquí para abrirlo)$/}).isVisible();
    await opener.click();
    if (firstReveal) {
      // on an exchange the reveal leads to the person's page; in onboarding its one button goes on to Your sizes
      const see = page.getByRole("button", {name: /^(See .+’s page|Ver la página de .+)$/});
      const onboarding = page.getByRole("link", {name: /^(Next: your sizes|Siguiente: tus tallas)$/});
      await expect(see.or(onboarding)).toBeVisible({timeout: 10_000});
      if (await see.isVisible()) await see.click();
    }
  }
  await expect(heading).toBeVisible();
  return (await heading.textContent())!.replace(/^(You’re giving to|Le regalas a)/, "").trim();
}
