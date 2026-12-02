import {getLocale} from "next-intl/server";
import {redirect} from "next/navigation";
import {requireWelcomeViewer, type WelcomeProps} from "../viewer";
import {screenTitle} from "../../sign-in/title";
import {HomeScreenStep} from "./home-screen-step";

export async function generateMetadata() {
  return screenTitle("homeStep.title");
}

/** Step 5, on your own phone only: put the app on the home screen, or skip it. A borrowed phone is not yours. */
export default async function WelcomeHomeScreenPage(props: WelcomeProps = {}) {
  const viewer = await requireWelcomeViewer(props);
  if (viewer.borrowed) redirect(`/${await getLocale()}/welcome/done?borrowed=${viewer.sessionId}`);
  return <HomeScreenStep key={viewer.actingAs} familyId={viewer.familyId} actingAs={viewer.actingAs} />;
}
