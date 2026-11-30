import {expect, type Locator} from "@playwright/test";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};

/**
 * Gets the close sheet to its final confirm. Before gift day the sheet first asks to close anyway, so
 * fixtures with a fixed gift day keep working on either side of that date.
 */
export async function passEarlyClose(dialog: Locator, locale: "en" | "es" = "en") {
  const {season} = locale === "en" ? en : es;
  const anyway = dialog.getByRole("button", {name: season.closeAnyway, exact: true});
  const marks = dialog.getByText(season.closeMarks, {exact: true});
  await expect(anyway.or(marks)).toBeVisible();
  if (await anyway.isVisible()) await anyway.click();
  await expect(marks).toBeVisible();
}
