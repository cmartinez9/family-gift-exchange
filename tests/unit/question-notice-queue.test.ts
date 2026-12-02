import {CLOUD_EVENT_TYPE_V2BETA} from "@vercel/queue";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import configuration from "../../vercel.json";
import {deliverPendingPushForFamily} from "../../src/server/messages/delivery";

vi.mock("../../src/server/messages/delivery", () => ({deliverPendingPushForFamily: vi.fn(async () => ({retryableHeldNotices: false}))}));
vi.mock("@vercel/queue", async (importOriginal) => {
  const sdk = await importOriginal<typeof import("@vercel/queue")>();
  const client = new sdk.QueueClient({region: "iad1", token: "test-token", deploymentId: "dpl_test"});
  return {...sdk, handleCallback: client.handleCallback};
});

let POST: typeof import("../../src/app/api/queues/list-question-notices/route")["POST"];
const trigger = configuration.functions["src/app/api/queues/list-question-notices/route.ts"].experimentalTriggers[0];

beforeEach(async () => {
  vi.resetAllMocks();
  vi.mocked(deliverPendingPushForFamily).mockResolvedValue({retryableHeldNotices: false});
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
  ({POST} = await import("../../src/app/api/queues/list-question-notices/route"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function callback() {
  return new Request("https://gifts.example/api/queues/list-question-notices", {
    method: "POST",
    headers: {
      "content-type": "application/json", "ce-type": CLOUD_EVENT_TYPE_V2BETA,
      "ce-vqsqueuename": trigger.topic, "ce-vqsconsumergroup": "held-notices",
      "ce-vqsmessageid": "notice-1", "ce-vqsreceipthandle": "receipt-1", "ce-vqsregion": "iad1",
    },
    body: JSON.stringify({familyId: "family-to-deliver"}),
  });
}

it("consumes the configured delayed topic and acknowledges after delivering the family's notices", async () => {
  expect(trigger).toEqual({type: "queue/v2beta", topic: "list-question-notices", retryAfterSeconds: 30});
  expect(configuration.crons).toEqual([{path: "/api/cron/notifications", schedule: "0 17 * * *"}]);
  const response = await POST(callback());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({status: "success"});
  expect(deliverPendingPushForFamily).toHaveBeenCalledExactlyOnceWith("family-to-deliver");
  expect(fetch).toHaveBeenCalled();
});

it("leaves a failed delivery for the queue to retry", async () => {
  vi.mocked(deliverPendingPushForFamily).mockRejectedValueOnce(new Error("database unavailable"));
  const response = await POST(callback());
  expect(response.status).toBe(500);
  expect(deliverPendingPushForFamily).toHaveBeenCalledExactlyOnceWith("family-to-deliver");
});

it("does not acknowledge retryable held pushes and acknowledges the successful retry", async () => {
  vi.mocked(deliverPendingPushForFamily).mockResolvedValueOnce({retryableHeldNotices: true});
  expect((await POST(callback())).status).toBe(500);
  expect(fetch).not.toHaveBeenCalled();
  expect((await POST(callback())).status).toBe(200);
  expect(deliverPendingPushForFamily).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenCalledOnce();
});

it("rejects malformed callbacks without touching family data", async () => {
  const response = await POST(new Request("https://gifts.example/api/queues/list-question-notices", {
    method: "POST", headers: {"content-type": "application/json"}, body: "{}",
  }));
  expect(response.status).toBe(400);
  expect(deliverPendingPushForFamily).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});
