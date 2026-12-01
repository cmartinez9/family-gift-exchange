import type {CSSProperties} from "react";
import {cn} from "@/components/ui/cn";
import {bitmapSize, MOTIFS} from "@/components/ui/knit/knit";
import {FairIsleBand} from "@/components/ui/knit/knit-svg";
import {KnitMotif} from "@/components/ui/knit/knit-motif";
import {hideWhileTyping} from "@/components/ui/screen";
import {StartForm} from "./form";

const GIFT_CELL = 9.5;

/**
 * The knitted gift over its band of trees, as large as the phone leaves room for above the title (ui.css
 * `.fge-fit-art`): full size on a tall phone, smaller on a short one, and gone when the form needs the room.
 */
function StartArt() {
  const style = {"--fit-gift-height": `${bitmapSize(MOTIFS.gift, GIFT_CELL).height}px`} as CSSProperties;
  return (
    <div aria-hidden="true" className={cn("fge-fit-art", hideWhileTyping)} style={style} data-start-art="">
      <div className="fge-fit-art-inner">
        <KnitMotif name="gift" cell={GIFT_CELL} className="fge-fit-gift" />
        <FairIsleBand kind="trees" cell={5} className="shrink-0" />
      </div>
    </div>
  );
}

export default function StartPage() {
  return <StartForm art={<StartArt />} />;
}
