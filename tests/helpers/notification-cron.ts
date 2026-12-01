import type {APIRequestContext, APIResponse} from "@playwright/test";
import {Client} from "pg";

/** The cron drains work across all families in the shard's database. */
export async function withNotificationCron<T>(request: APIRequestContext, check: (run: () => Promise<APIResponse>) => Promise<T>) {
  const connection = new Client({connectionString: process.env.DATABASE_URL!});
  await connection.connect();
  try {
    await connection.query("SELECT pg_advisory_lock(hashtext('fge-e2e-notification-cron'))");
    return await check(() => request.get("/api/cron/notifications", {
      headers: {authorization: `Bearer ${process.env.E2E_CRON_SECRET}`},
    }));
  } finally {
    await connection.end();
  }
}

export function runNotificationCron(request: APIRequestContext) {
  return withNotificationCron(request, (run) => run());
}
