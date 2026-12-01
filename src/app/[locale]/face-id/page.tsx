import {requireViewer, type Viewer} from "@/server/auth";
import {listExchanges} from "@/server/draw";
import {FaceIdOffer} from "../sign-in/get-in";
import {SignInHelp} from "../sign-in/screen";
import {screenTitle} from "../sign-in/title";
import {welcomeAssignment} from "../welcome/assignment";

export async function generateMetadata() {
  return screenTitle("face.title");
}

/** A new family's setup starts at step 1, the exchange itself; the family page is the fallback. */
async function setupStart(viewer: Viewer) {
  const exchange = (await listExchanges(viewer)).find(({status}) => status === "setup");
  return exchange ? `/exchanges/${exchange.id}/manage` : "/family";
}

export default async function FaceIdPage({searchParams}: {searchParams: Promise<{setup?: string; welcome?: string}>}) {
  const viewer = await requireViewer();
  const search = await searchParams;
  const welcome = search.welcome === "1";
  // the organizer goes on to set up the family; a new member goes on to onboarding, straight to its sizes when
  // there is no person to open yet, so the next step arrives without an empty screen between
  const next = search.setup === "1" && viewer.isOrganizer ? await setupStart(viewer)
    : welcome ? ((await welcomeAssignment(viewer)).assignment ? "/welcome" : "/welcome/sizes") : "/account";
  return <FaceIdOffer next={next} steps={welcome} help={<SignInHelp familyId={viewer.familyId} personId={viewer.personId} />} />;
}
