// @vitest-environment jsdom
import {act, type ReactNode} from "react";
import {createRoot, type Root} from "react-dom/client";
import {NextIntlClientProvider} from "next-intl";
import {redirect} from "next/navigation";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import en from "../../messages/en.json";
import {QuestionBoardScreen} from "../../src/app/[locale]/lists/questions/board";
import {answerQuestion, checkQuestion, postQuestion} from "../../src/app/[locale]/lists/questions/actions";
import {runQuestionAction} from "../../src/app/[locale]/lists/questions/client-action";
import type {QuestionBoard} from "../../src/server/lists/questions";

vi.mock("../../src/app/[locale]/lists/questions/actions", () => ({
  answerQuestion: vi.fn(), checkQuestion: vi.fn(), postQuestion: vi.fn(), removeQuestion: vi.fn(), restoreQuestion: vi.fn(),
}));
vi.mock("@/components/ui/screen", () => ({
  Screen: ({children, actions}: {children: ReactNode; actions: ReactNode}) => <main>{children}{actions}</main>,
}));
vi.mock("@/components/ui/page-header", () => ({
  BackRow: () => null, PageTitle: ({title}: {title: string}) => <h1>{title}</h1>,
}));
vi.mock("@/components/ui/sheet", () => ({
  Sheet: ({open, title, children}: {open: boolean; title: ReactNode; children: ReactNode}) => open
    ? <section role="dialog"><h2>{title}</h2>{children}</section> : null,
}));
vi.mock("@/components/ui/navigation", () => ({
  AppLink: ({children}: {children: ReactNode}) => <a>{children}</a>,
}));
vi.mock("@/components/ui/toast", () => ({toast: vi.fn()}));
vi.mock("@/components/ui/motion/haptic", () => ({haptic: vi.fn()}));

let container: HTMLDivElement;
let root: Root;
const checked = {text: "Coffee or tea in the morning?", draft: "sealed-draft"};
const typed = "do you prefer tea or coffee??";
const empty: QuestionBoard = {
  own: {id: "elena", name: "Elena", waiting: [], answered: []}, people: [], askable: [{id: "rosa", name: "Rosa"}],
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render(board = empty, askFor?: string) {
  await act(async () => root.render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="America/Chicago">
      <QuestionBoardScreen board={board} askFor={askFor} />
    </NextIntlClientProvider>,
  ));
}

function button(label: string) {
  const found = [...container.querySelectorAll("button")].find((entry) => entry.textContent === label);
  expect(found).toBeDefined();
  return found!;
}

async function click(label: string) {
  await act(async () => button(label).click());
}

async function type(text: string) {
  const field = container.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", {bubbles: true}));
  });
}

function expectUnavailable() {
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(en.questions.errors.unavailable);
}

it("keeps the typed question after a rejected check and lets the check be retried", async () => {
  vi.mocked(checkQuestion).mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce({checked});
  await render(empty, "rosa");
  await type(typed);
  await click(en.questions.check);
  expectUnavailable();
  expect(container.querySelector("textarea")?.value).toBe(typed);
  expect(button(en.questions.check).disabled).toBe(false);
  await click(en.questions.check);
  expect(checkQuestion).toHaveBeenNthCalledWith(2, "rosa", typed);
  expect(container.querySelector("[data-question-check]")?.textContent).toBe(checked.text);
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("keeps the checked draft across rejected posts and retains the original words for editing", async () => {
  vi.mocked(checkQuestion).mockResolvedValue({checked});
  vi.mocked(postQuestion).mockRejectedValue(new TypeError("Failed to fetch"));
  await render(empty, "rosa");
  await type(typed);
  await click(en.questions.check);
  await click(en.questions.post);
  expectUnavailable();
  expect(container.querySelector("[data-question-check]")?.textContent).toBe(checked.text);
  expect(button(en.questions.post).disabled).toBe(false);
  await click(en.questions.post);
  expect(postQuestion).toHaveBeenNthCalledWith(1, "rosa", checked.draft);
  expect(postQuestion).toHaveBeenNthCalledWith(2, "rosa", checked.draft);
  await click(en.questions.change);
  expect(container.querySelector("textarea")?.value).toBe(typed);
});

it.each([false, true])("keeps an answer after a rejected request and allows retry (editing=%s)", async (editing) => {
  const question = {id: "question", text: checked.text, answer: editing ? "Tea" : null, waitingAnswer: false, answeredToday: false};
  const board = {...empty, own: {...empty.own, waiting: editing ? [] : [question], answered: editing ? [question] : []}};
  vi.mocked(answerQuestion).mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce({pending: false});
  await render(board);
  if (editing) await click(en.questions.changeAnswer);
  await type("Coffee, black.");
  await click(en.questions.send);
  expectUnavailable();
  expect(container.querySelector("textarea")?.value).toBe("Coffee, black.");
  expect(button(en.questions.send).disabled).toBe(false);
  await click(en.questions.send);
  expect(answerQuestion).toHaveBeenNthCalledWith(2, "question", "Coffee, black.");
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("lets the router handle a sign-in redirect", async () => {
  let navigation: unknown;
  try {
    redirect("/en/sign-in");
  } catch (error) {
    navigation = error;
  }
  expect(navigation).toBeInstanceOf(Error);
  await expect(runQuestionAction(() => Promise.reject(navigation))).rejects.toBe(navigation);
});
