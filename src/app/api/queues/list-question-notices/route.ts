import {handleCallback} from "@vercel/queue";
import {deliverPendingPushForFamily} from "../../../../server/messages/delivery";

export const POST = handleCallback(async ({familyId}: {familyId: string}) => {
  await deliverPendingPushForFamily(familyId);
});
