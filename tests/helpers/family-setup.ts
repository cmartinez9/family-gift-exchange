import {expect, type Page} from "@playwright/test";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};

export async function openFamilyAfterDetails(page: Page, locale: "en" | "es" = "en") {
  const {draw} = locale === "en" ? en : es;
  // after creating a family, setup opens on step 1: the exchange itself
  await expect(page.getByText(draw.setup.progress.replace("{step}", "1").replace("{total}", "5"))).toBeVisible();
  await expect(page.getByRole("heading", {name: draw.setup.exchangeTitle})).toBeVisible();
  await page.getByRole("button", {name: draw.setup.nextPeople}).click();
  await expect(page.getByRole("heading", {name: draw.setup.peopleTitle})).toBeVisible();
  await page.goto(`/${locale}/family`);
  await expect(page.getByRole("heading", {name: draw.setup.housesTitle})).toBeVisible();
}
