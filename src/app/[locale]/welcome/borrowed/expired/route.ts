import {getLocale} from "next-intl/server";
import {redirect} from "next/navigation";
import {getViewer} from "@/server/auth";
import {phoneOwnerLanguage} from "@/server/auth/borrowed";
import {clearStaleBorrowedSession} from "@/server/auth/request";
import {withFamily} from "@/server/db/client";

export async function GET() {
  const viewer = await getViewer();
  await clearStaleBorrowedSession(viewer);
  const locale = await getLocale();
  if (viewer?.borrowed) redirect(`/${locale}/welcome/${viewer.borrowed.hidden ? "done" : "borrowed"}`);
  // the relative's sign-in is over: the phone is its owner's again, in the owner's own language
  const language = viewer && await withFamily(viewer.familyId, (tx) => phoneOwnerLanguage(tx, viewer));
  redirect(`/${language || locale}`);
}
