import {expect, it} from "vitest";
import en from "../../messages/en.json";
import es from "../../messages/es.json";
import {needsNudge, nudgeTemplate} from "../../src/server/messages/nudge-needs";
import {renderMessage} from "../../src/server/messages/templates";

it("offers a nudge when the list is empty, the sizes are not done, or both", () => {
  expect(needsNudge({list: true, sizes: []})).toBe(true);
  expect(needsNudge({list: false, sizes: ["shoes"]})).toBe(true);
  expect(needsNudge({list: true, sizes: ["tops", "bottoms", "shoes"]})).toBe(true);
  expect(needsNudge({list: false, sizes: []})).toBe(false);
  expect(needsNudge(undefined)).toBe(false);
});

it("picks the notice that says what is missing", () => {
  expect(nudgeTemplate({list: true, sizes: []})).toBe("list-nudge");
  expect(nudgeTemplate({list: false, sizes: ["bottoms"]})).toBe("sizes-nudge");
  expect(nudgeTemplate({list: true, sizes: ["tops", "shoes"]})).toBe("list-sizes-nudge");
});

it.each([["en", en], ["es", es]] as const)("asks for the list, the sizes or both in %s", (language, messages) => {
  const templates = messages.notify.templates;
  expect(renderMessage(language, {template: "list-nudge"})).toEqual(templates["list-nudge"]);
  expect(renderMessage(language, {template: "sizes-nudge"})).toEqual(templates["sizes-nudge"]);
  expect(renderMessage(language, {template: "list-sizes-nudge"})).toEqual(templates["list-sizes-nudge"]);
  const sizesWord = language === "es" ? "tallas" : "sizes";
  expect(templates["sizes-nudge"].body).toContain(sizesWord);
  expect(templates["list-sizes-nudge"].body).toContain(sizesWord);
  expect(templates["list-nudge"].body).not.toContain(sizesWord);
});
