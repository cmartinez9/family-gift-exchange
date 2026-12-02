// @vitest-environment jsdom
import {act, type ReactNode} from "react";
import {createRoot, type Root} from "react-dom/client";
import {NextIntlClientProvider} from "next-intl";
import {redirect} from "next/navigation";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import en from "../../messages/en.json";
import es from "../../messages/es.json";
import {QuestionBoardScreen} from "../../src/app/[locale]/lists/questions/board";
import {answerQuestion, checkQuestion, postQuestion, removeQuestion, restoreQuestion} from "../../src/app/[locale]/lists/questions/actions";
import {runQuestionAction} from "../../src/app/[locale]/lists/questions/client-action";
import {TakeBack} from "../../src/app/[locale]/account/questions/take-back";
import {takeBackQuestion} from "../../src/app/[locale]/account/questions/actions";
import {dismissToast, ToastHost} from "../../src/components/ui/toast";
import type {QuestionBoard} from "../../src/server/lists/questions";

vi.mock("../../src/app/[locale]/lists/questions/actions", () => ({
  answerQuestion: vi.fn(), checkQuestion: vi.fn(), postQuestion: vi.fn(), removeQuestion: vi.fn(), restoreQuestion: vi.fn(),
}));
vi.mock("../../src/app/[locale]/account/questions/actions", () => ({takeBackQuestion: vi.fn()}));
vi.mock("@/components/ui/screen", () => ({
  Screen: ({children, actions}: {children: ReactNode; actions: ReactNode}) => <main>{children}{actions}</main>,
}));
vi.mock("@/components/ui/page-header", () => ({
  BackRow: () => null, PageTitle: ({title}: {title: string}) => <h1>{title}</h1>,
}));
vi.mock("@/components/ui/sheet", () => ({
  Sheet: ({open, title, children, onClose, closeLabel}: {
    open: boolean; title: ReactNode; children: ReactNode; onClose: () => void; closeLabel: string;
  }) => open ? <section role="dialog"><h2>{title}</h2><button onClick={onClose}>{closeLabel}</button>{children}</section> : null,
}));
vi.mock("@/components/ui/navigation", () => ({
  AppLink: ({children}: {children: ReactNode}) => <a>{children}</a>,
}));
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
  await act(async () => { dismissToast(); root.unmount(); });
  container.remove();
  vi.unstubAllGlobals();
});

async function render(board = empty, askFor?: string, locale: "en" | "es" = "en") {
  await renderNode(<QuestionBoardScreen board={board} askFor={askFor} />, locale);
}

async function renderNode(node: ReactNode, locale: "en" | "es" = "en") {
  await act(async () => root.render(
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : es} timeZone="America/Chicago">
      {node}<ToastHost undoLabel="Undo" />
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

async function type(text: string, field = container.querySelector("textarea")!) {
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

it.each([false, true])("locks the recipient while checking and allows changes afterward (failure=%s)", async (failure) => {
  const response = Promise.withResolvers<Awaited<ReturnType<typeof checkQuestion>>>();
  vi.mocked(checkQuestion).mockReturnValueOnce(response.promise);
  vi.mocked(postQuestion).mockResolvedValueOnce({posted: true});
  await render({
    ...empty,
    own: {...empty.own, id: "luis", name: "Luis"},
    askable: [{id: "elena", name: "Elena"}, {id: "rosa", name: "Rosa"}],
  }, "elena");
  await type(typed);
  await click(en.questions.check);
  const elena = container.querySelector<HTMLInputElement>('input[value="elena"]')!;
  const rosa = container.querySelector<HTMLInputElement>('input[value="rosa"]')!;
  expect(elena.matches(":disabled")).toBe(true);
  expect(rosa.matches(":disabled")).toBe(true);
  await act(async () => rosa.closest("label")!.click());
  expect(elena.checked).toBe(true);
  expect(rosa.checked).toBe(false);
  expect(checkQuestion).toHaveBeenCalledExactlyOnceWith("elena", typed);
  await act(async () => {
    if (failure) response.reject(new TypeError("Failed to fetch"));
    else response.resolve({checked});
  });
  if (failure) {
    expectUnavailable();
    expect(container.querySelector("textarea")?.value).toBe(typed);
  } else {
    await click(en.questions.post);
    expect(postQuestion).toHaveBeenCalledExactlyOnceWith("elena", checked.draft);
    await click(en.questions.ask);
  }
  const availableRosa = container.querySelector<HTMLInputElement>('input[value="rosa"]')!;
  expect(availableRosa.matches(":disabled")).toBe(false);
  await act(async () => availableRosa.closest("label")!.click());
  expect(availableRosa.checked).toBe(true);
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

it("prevents changing the checked question while posting and re-enables editing after failure", async () => {
  const response = Promise.withResolvers<Awaited<ReturnType<typeof postQuestion>>>();
  vi.mocked(checkQuestion).mockResolvedValue({checked});
  vi.mocked(postQuestion).mockReturnValueOnce(response.promise);
  await render(empty, "rosa");
  await type(typed);
  await click(en.questions.check);
  await click(en.questions.post);
  expect(button(en.questions.change).disabled).toBe(true);
  await click(en.questions.change);
  expect(container.querySelector("textarea")).toBeNull();
  expect(container.querySelector("[data-question-check]")?.textContent).toBe(checked.text);
  await act(async () => response.resolve({error: "unavailable"}));
  expect(button(en.questions.change).disabled).toBe(false);
  await click(en.questions.change);
  expect(container.querySelector("textarea")?.value).toBe(typed);
});

it("preserves an unsent answer and retained question draft when removal fails", async () => {
  const question = {id: "question", text: checked.text, answer: null, waitingAnswer: false, answeredToday: false};
  vi.mocked(removeQuestion).mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await render({...empty, own: {...empty.own, waiting: [question]}});
  await type("Coffee, black.");
  await click(en.questions.ask);
  await type(typed, container.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!);
  await click(en.ui.close);
  await click(en.questions.takeOff);
  expect(container.querySelector("[data-toast-host]")?.textContent).toContain(en.questions.errors.unavailable);
  expect(container.querySelector("textarea")?.value).toBe("Coffee, black.");
  expect(button(en.questions.takeOff).disabled).toBe(false);
  await click(en.questions.ask);
  expect(container.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')?.value).toBe(typed);
});

it("shows unavailable feedback when Undo restoration rejects", async () => {
  const question = {id: "question", text: checked.text, answer: null, waitingAnswer: false, answeredToday: false};
  vi.mocked(removeQuestion).mockResolvedValueOnce({done: true});
  vi.mocked(restoreQuestion).mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await render({...empty, own: {...empty.own, waiting: [question]}});
  await click(en.questions.takeOff);
  await click("Undo");
  expect(restoreQuestion).toHaveBeenCalledExactlyOnceWith("question");
  expect(container.querySelector("[data-toast-host]")?.textContent).toContain(en.questions.errors.unavailable);
});

it("shows unavailable feedback for a rejected Take back and permits retry", async () => {
  vi.mocked(takeBackQuestion).mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce({done: true});
  await renderNode(<TakeBack questionId="question" label={en.questions.takeBack} name="Take back question" />);
  await click(en.questions.takeBack);
  expect(container.querySelector("[data-toast-host]")?.textContent).toContain(en.questions.errors.unavailable);
  expect(button(en.questions.takeBack).disabled).toBe(false);
  await click(en.questions.takeBack);
  expect(takeBackQuestion).toHaveBeenNthCalledWith(2, "question");
  expect(container.querySelector("[data-toast-host]")?.textContent).toContain(en.questions.tookBack);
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

it.each([false, true])("keeps the answer read-only while sending and restores editing after failure (editing=%s)", async (editing) => {
  const response = Promise.withResolvers<Awaited<ReturnType<typeof answerQuestion>>>();
  const question = {id: "question", text: checked.text, answer: editing ? "Tea" : null, waitingAnswer: false, answeredToday: false};
  const board = {...empty, own: {...empty.own, waiting: editing ? [] : [question], answered: editing ? [question] : []}};
  vi.mocked(answerQuestion).mockReturnValueOnce(response.promise).mockResolvedValueOnce({pending: false});
  await render(board);
  if (editing) await click(en.questions.changeAnswer);
  expect(container.querySelector("textarea")?.readOnly).toBe(false);
  await type("Coffee, black.");
  await click(en.questions.send);
  expect(container.querySelector("textarea")?.readOnly).toBe(true);
  expect(container.querySelector("textarea")?.disabled).toBe(false);
  expect(container.querySelector("textarea")?.value).toBe("Coffee, black.");
  expect(answerQuestion).toHaveBeenCalledExactlyOnceWith("question", "Coffee, black.");
  await act(async () => response.resolve({error: "unavailable"}));
  expect(container.querySelector("textarea")?.readOnly).toBe(false);
  expect(container.querySelector("textarea")?.value).toBe("Coffee, black.");
  await type("Coffee, no milk.");
  await click(en.questions.send);
  expect(answerQuestion).toHaveBeenNthCalledWith(2, "question", "Coffee, no milk.");
});

it.each([
  ["en", false], ["es", false], ["en", true], ["es", true],
] as const)("shows answer conflict guidance in %s and retains text for retry (editing=%s)", async (locale, editing) => {
  const messages = locale === "en" ? en : es;
  const text = locale === "en" ? "Coffee, black." : "Café, negro.";
  const question = {id: "question", text: checked.text, answer: editing ? "Tea" : null, waitingAnswer: false, answeredToday: false};
  const board = {...empty, own: {...empty.own, waiting: editing ? [] : [question], answered: editing ? [question] : []}};
  vi.mocked(answerQuestion).mockResolvedValueOnce({error: "conflict"}).mockResolvedValueOnce({pending: false});
  await render(board, undefined, locale);
  if (editing) await click(messages.questions.changeAnswer);
  await type(text);
  await click(messages.questions.send);
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(messages.questions.errors.conflict);
  expect(container.querySelector('[role="alert"]')?.textContent).not.toBe(messages.questions.errors.answered);
  expect(container.querySelector("textarea")?.value).toBe(text);
  expect(button(messages.questions.send).disabled).toBe(false);
  await click(messages.questions.send);
  expect(answerQuestion).toHaveBeenNthCalledWith(2, "question", text);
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
