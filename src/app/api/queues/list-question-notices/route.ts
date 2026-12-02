import {handleCallback} from "@vercel/queue";
import {deliverPendingPushForFamily} from "../../../../server/messages/delivery";

export const POST = handleCallback(async ({familyId}: {familyId: string}) => {
  const delivery = await deliverPendingPushForFamily(familyId);
  if (delivery.retryableHeldNotices) throw new Error("Held question notice delivery needs retry");
});
