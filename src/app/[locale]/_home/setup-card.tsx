"use client";

import {useState, type ReactNode} from "react";
import {useRouter} from "next/navigation";
import {useTranslations} from "next-intl";
import {hideSetup} from "@/components/home-screen/actions";
import {homeScreenDone} from "@/components/home-screen/added";
import {HomeScreenSheet} from "@/components/home-screen/home-screen-sheet";
import {useStandalone} from "@/components/home-screen/install-state";
import {Button, ButtonLink, IconButton} from "@/components/ui/button";
import {Card, Chevron, Rows, stackRow, stackWords} from "@/components/ui/card";
import {cn} from "@/components/ui/cn";
import {Tick} from "@/components/ui/inputs";
import {haptic} from "@/components/ui/motion/haptic";
import {AppLink} from "@/components/ui/navigation";
import {toast} from "@/components/ui/toast";

type Row = "list" | "sizes" | "home";

/** Rows sit 14px in from the track's sides; the lines between them run the track's whole width. */
const inset = "px-3.5 max-[299px]:px-3";

/** One row's tick and words. A done row is a single quiet line; only the open home-screen row has a second line. */
function RowWords({done, title, sub, doneLabel}: {done: boolean; title: string; sub?: string; doneLabel: string}) {
  return (
    <span className={cn("flex min-h-14 min-w-0 flex-1 items-center gap-3.5 py-2", stackRow)}>
      <Tick done={done} />
      <span className={cn("flex min-w-0 flex-1 flex-col", stackWords)}>
        <span className={cn("text-row-title", done && "text-[var(--fg-muted)]")}>
          {title}
          {done && <span className="sr-only">, {doneLabel}</span>}
        </span>
        {sub && <span className="text-body text-[var(--fg-muted)]">{sub}</span>}
      </span>
    </span>
  );
}

/**
 * "Finish setting up" (Home's option C): what All set left for later, as one gold card. Its rows, pressed into
 * the card's track, are Your list, Your sizes and Home screen; done rows are ticked, and the first open row
 * carries the card's one ink button. The cross (with Undo) only shows once the list has something, so it never
 * hides the ask for a first idea. The card is gone for good once all three are done or after the cross.
 */
export function SetupCard({list, sizes, said, iconSignIn, listHref, sizesHref, familyId, actingAs}: {
  list: boolean; sizes: boolean;
  /** "I added it" was chosen. */
  said: boolean;
  /** A sign-in from the home-screen icon is remembered. */
  iconSignIn: boolean;
  listHref: string; sizesHref: string; familyId: string; actingAs: string;
}) {
  const t = useTranslations("homeScreen");
  const router = useRouter();
  const standalone = useStandalone(false);
  const [addedHere, setAddedHere] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [guide, setGuide] = useState(false);
  const home = homeScreenDone({said: said || addedHere, iconSignIn, standalone});
  const done: Record<Row, boolean> = {list, sizes, home};
  const rows: readonly Row[] = ["list", "sizes", "home"];
  const first = rows.find((row) => !done[row]);
  const titles: Record<Row, string> = {list: t("setupList"), sizes: t("setupSizes"), home: t("setupHome")};

  const openGuide = () => {
    haptic("soft");
    setGuide(true);
  };
  const put = (away: boolean) => {
    setHidden(away);
    void hideSetup(actingAs, away).then(() => router.refresh(), () => setHidden(false));
  };

  const action: Record<Row, ReactNode> = {
    list: <ButtonLink variant="card" icon="plus" href={listHref} transition="tab">{t("listButton")}</ButtonLink>,
    sizes: <ButtonLink variant="card" icon="shirt" href={sizesHref} transition="push">{t("setupSizesButton")}</ButtonLink>,
    home: <Button variant="card" icon="phone" aria-haspopup="dialog" onClick={openGuide}>{t("setupHomeButton")}</Button>,
  };

  return (
    <>
      {!hidden && first && (
        <Card tone="next" data-setup="">
          {/* at the largest text size the title takes the card's width under the cross */}
          <div className={cn("-my-1.5 flex min-h-12 items-center gap-3", stackRow)}>
            <h2 className={cn("flex-1 text-card-title", stackWords)}>{t("setupTitle")}</h2>
            {/* while the list is empty the cross would hide its one ask, so it waits for the first thing */}
            {list && (
              <IconButton icon="close" label={t("setupHide")} tone="track" className="ml-auto" onClick={() => {
                haptic("soft");
                put(true);
                toast({message: t("setupHidden"), icon: "undo", undo: () => put(false)});
              }} />
            )}
          </div>
          <div className="fge-well mt-3 rounded-track bg-[var(--track)]">
            <Rows as="ul">
              {rows.map((row) => {
                const sub = row === "home" && !done.home ? t("setupHomeLead") : undefined;
                const words = <RowWords done={done[row]} title={titles[row]} sub={sub} doneLabel={t("setupDone")} />;
                if (done[row]) return <li key={row} data-row={row} data-done="" className={inset}>{words}</li>;
                if (row === first) {
                  return (
                    <li key={row} data-row={row} className={cn("flex flex-col pb-3.5", inset)}>
                      {words}
                      <div className="pt-1">{action[row]}</div>
                    </li>
                  );
                }
                const trail = <><span className="flex flex-1">{words}</span><span className="flex shrink-0 pl-2"><Chevron /></span></>;
                const press = cn("fge-press flex w-full items-center rounded-track text-left", inset);
                return (
                  <li key={row} data-row={row}>
                    {row === "home" ? (
                      <button type="button" aria-haspopup="dialog" onClick={openGuide} className={cn(press, "cursor-pointer")}>{trail}</button>
                    ) : (
                      <AppLink href={row === "list" ? listHref : sizesHref} transition={row === "list" ? "tab" : "push"} className={press}>
                        {trail}
                      </AppLink>
                    )}
                  </li>
                );
              })}
            </Rows>
          </div>
        </Card>
      )}
      <HomeScreenSheet open={guide} familyId={familyId} actingAs={actingAs} onClose={() => setGuide(false)} onAdded={() => setAddedHere(true)}
        // Home catches up once the sheet is away: the row is ticked, or the card has gone and the next step shows
        onAddedClosed={() => router.refresh()} />
    </>
  );
}
