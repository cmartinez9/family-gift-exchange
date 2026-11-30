import {expect, it} from "vitest";
import {homeNextStep} from "../../src/app/[locale]/_home/next-step";

const quiet = {pinResets: 0, questions: 0, listEmpty: false, unread: 0};

it("puts a waiting PIN reset first, above an empty list and a question", () => {
  expect(homeNextStep({pinResets: 1, questions: 2, listEmpty: true, unread: 3})).toBe("pinReset");
});

it("puts a question for you above your own empty list and unread notices", () => {
  expect(homeNextStep({...quiet, questions: 1, listEmpty: true, unread: 1})).toBe("question");
});

it("puts keys still to send after a question and above the organizer's own empty list", () => {
  expect(homeNextStep({...quiet, questions: 1, unsentKeys: 2})).toBe("question");
  expect(homeNextStep({...quiet, unsentKeys: 2, listEmpty: true, unread: 1})).toBe("keys");
});

it("falls back to the list, then a notice, then the install card", () => {
  expect(homeNextStep({...quiet, listEmpty: true, unread: 1})).toBe("list");
  expect(homeNextStep({...quiet, unread: 1})).toBe("notice");
  expect(homeNextStep(quiet)).toBe("install");
});
