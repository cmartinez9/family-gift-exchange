// @vitest-environment jsdom
import type {ReactNode} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {createTranslator, NextIntlClientProvider} from "next-intl";
import {beforeEach, expect, it, vi} from "vitest";
import en from "../../messages/en.json";
import AskedQuestionsPage from "../../src/app/[locale]/account/questions/page";
import {listAskedQuestions, type AskedQuestion} from "../../src/server/lists/questions";

vi.mock("@/server/auth", () => ({requireViewer: async () => ({
  familyId: "family", personId: "asker", actingAs: "asker", sessionId: "session", isOrganizer: false,
})}));
vi.mock("@/server/lists/questions", () => ({listAskedQuestions: vi.fn()}));
vi.mock("../../src/app/[locale]/account/questions/actions", () => ({takeBackQuestion: vi.fn()}));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "en",
  getTranslations: async (namespace: "questions" | "ui" | "getIn.you") => createTranslator({locale: "en", messages: en, namespace}),
}));
vi.mock("@/components/ui/screen", () => ({Screen: ({children}: {children: ReactNode}) => <main>{children}</main>}));
vi.mock("@/components/ui/page-header", () => ({BackRow: () => null, PageTitle: ({title}: {title: string}) => <h1>{title}</h1>}));
vi.mock("@/components/ui/navigation", () => ({AppLink: ({children}: {children: ReactNode}) => <a>{children}</a>}));

beforeEach(() => vi.clearAllMocks());

it.each([
  {state: "unanswered", answer: null, canTakeBack: true},
  {state: "answer pending translation", answer: null, canTakeBack: false},
  {state: "answered", answer: "Coffee, black", canTakeBack: false},
])("only offers withdrawal for an eligible question: $state", async ({answer, canTakeBack}) => {
  const question: AskedQuestion = {id: "question", ownerName: "Elena", text: "Coffee or tea?", answer, canTakeBack};
  vi.mocked(listAskedQuestions).mockResolvedValueOnce([question]);
  const tree = await AskedQuestionsPage();
  const output = document.createElement("div");
  output.innerHTML = renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="America/Chicago">{tree}</NextIntlClientProvider>,
  );
  expect(output.textContent).toContain(question.text);
  expect(output.querySelectorAll("button")).toHaveLength(canTakeBack ? 1 : 0);
  if (canTakeBack) expect(output.querySelector("button")?.textContent).toBe(en.questions.takeBack);
});
