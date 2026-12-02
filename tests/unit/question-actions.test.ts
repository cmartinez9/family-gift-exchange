import {expect, it, vi} from "vitest";
import {answerQuestion} from "../../src/app/[locale]/lists/questions/actions";
import {answerListQuestion} from "../../src/server/lists/question-rewrites";
import {QuestionError} from "../../src/server/lists/questions";
import {revalidatePath} from "next/cache";

vi.mock("server-only", () => ({}));
vi.mock("@/server/auth", () => ({requireViewer: async () => ({
  familyId: "family", personId: "owner", actingAs: "owner", sessionId: "session", isOrganizer: false,
})}));
vi.mock("../../src/server/lists/question-rewrites", () => ({answerListQuestion: vi.fn(), checkListQuestion: vi.fn()}));
vi.mock("next/cache", () => ({revalidatePath: vi.fn()}));
vi.mock("next-intl/server", () => ({getLocale: async () => "en"}));

it("returns a distinct conflict result for a stale answer without reporting a successful save", async () => {
  vi.mocked(answerListQuestion).mockRejectedValueOnce(new QuestionError("conflict"));
  expect(await answerQuestion("question", "Coffee, black.")).toEqual({error: "conflict"});
  expect(revalidatePath).not.toHaveBeenCalled();
});
