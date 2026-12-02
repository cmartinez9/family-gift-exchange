import {expect, type Page} from "@playwright/test";
import en from "../../messages/en.json" with {type: "json"};
import es from "../../messages/es.json" with {type: "json"};

type Locale = "en" | "es";
const words = (locale: Locale) => (locale === "en" ? en : es);

/**
 * Asks on someone's list from the family's questions. Start from a page with "Ask {name} a question" (their person
 * page), or from the board with the ask sheet open. `idea` taps a question idea instead of typing.
 */
export async function askOnBoard(page: Page, locale: Locale, name: string, question: {text?: string; idea?: "size" | "color" | "have"}) {
  const m = words(locale);
  const sheet = page.getByRole("dialog", {name: m.questions.askTitle});
  if (!await sheet.isVisible()) {
    await page.getByRole("link", {name: m.draw.person.ask.replace("{name}", name), exact: true})
      .or(page.getByRole("link", {name: m.draw.person.askForIdeas.replace("{name}", name), exact: true}))
      .or(page.getByRole("button", {name: m.questions.ask, exact: true})).first().click();
  }
  await expect(sheet).toBeVisible();
  // from a person's page their list is already picked (relatives can share a name, so trust the pick)
  if (await sheet.locator("input[type=radio]:checked").count() === 0) await sheet.locator("label").filter({has: page.getByRole("radio", {name, exact: true})}).click();
  if (question.idea) await sheet.getByRole("button", {name: m.draw.person.suggestions[question.idea], exact: true}).click();
  if (question.text) await sheet.getByLabel(m.questions.field, {exact: true}).fill(question.text);
  await sheet.getByRole("button", {name: m.questions.check, exact: true}).click();
  const check = page.getByRole("dialog", {name: m.questions.checkTitle});
  await expect(check).toBeVisible({timeout: 30_000});
  const shown = (await check.locator("[data-question-check]").innerText()).trim();
  await check.getByRole("button", {name: m.questions.post, exact: true}).click();
  await expect(page.getByText(m.questions.posted.replace("{name}", name), {exact: true})).toBeVisible({timeout: 30_000});
  // The toast's timer can fire before the closing animation finishes; the next ask needs a closed sheet.
  await expect(sheet).toBeHidden();
  return shown;
}

/** Answers the first question waiting in the gold card on the family's questions. */
export async function answerOnBoard(page: Page, locale: Locale, answer: string) {
  const m = words(locale);
  const card = page.locator("[data-answer-card]").first();
  await card.getByLabel(m.questions.answerLabel, {exact: true}).fill(answer);
  await card.getByRole("button", {name: m.questions.send, exact: true}).click();
  await expect(page.getByText(m.questions.answerPosted, {exact: true})).toBeVisible({timeout: 30_000});
}
