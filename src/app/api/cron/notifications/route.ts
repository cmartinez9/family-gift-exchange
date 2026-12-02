import {timingSafeEqual} from "node:crypto";
import {retryAllWaitingAnswers} from "../../../../server/lists/question-rewrites";
import {runDailyReminders} from "../../../../server/messages/reminders";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization") ?? "";
  const actual = Buffer.from(authorization);
  const expected = Buffer.from(`Bearer ${secret}`);

  if (!secret || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return new Response(null, {status: 401});
  }

  await runDailyReminders();
  // Answers that could not be translated when they were sent; a failure here waits for the next run.
  await retryAllWaitingAnswers().catch((error: unknown) => {
    console.error("Answer retry failed", error instanceof Error ? error.name : "Unknown error");
  });
  return new Response(null, {status: 204});
}
