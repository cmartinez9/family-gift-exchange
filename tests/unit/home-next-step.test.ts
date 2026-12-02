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

it("puts Finish setting up at the list's rank: below PIN resets, questions and keys, above an empty list and notices", () => {
  expect(homeNextStep({...quiet, pinResets: 1, setup: true})).toBe("pinReset");
  expect(homeNextStep({...quiet, questions: 1, setup: true})).toBe("question");
  expect(homeNextStep({...quiet, unsentKeys: 1, setup: true})).toBe("keys");
  expect(homeNextStep({...quiet, setup: true, listEmpty: true, unread: 1})).toBe("setup");
  expect(homeNextStep({...quiet, setup: true})).toBe("setup");
});

it("once setup is finished or put away, falls back to the list, then a notice, then nothing", () => {
  expect(homeNextStep({...quiet, listEmpty: true, unread: 1})).toBe("list");
  expect(homeNextStep({...quiet, unread: 1})).toBe("notice");
  expect(homeNextStep(quiet)).toBeNull();
});
