import type {CSSProperties, ReactNode} from "react";
import {KnitSvg} from "@/components/ui/knit/knit-svg";
import {MOTIFS} from "@/components/ui/knit/knit";
import type {Phone} from "./install-state";

/**
 * The drawn phone the home-screen guide animates: not a recording of a real screen, but the same few taps drawn
 * in the app's own flat yarn colours. A gold ring is your finger; the row it lands on is gold, because gold is
 * the one thing to do now. The guide (home-screen-guide.tsx) moves it scene by scene; this file only draws.
 *
 * The drawing is 320 by 240 and scales with its column. Everything in it is decorative: the guide's numbered
 * steps carry the words, so the picture is one image with a short label.
 */

export type DemoLabels = {
  share: string; bookmark: string; find: string; copy: string; addHome: string; webApp: string; add: string; cancel: string;
  newTab: string; bookmarks: string; addHomeAndroid: string; install: string; installTitle: string; appName: string;
};

type Scene = {
  /** Where the finger rests, in the drawing's coordinates; null hides it. */
  tap: [number, number] | null;
  /** Which numbered step this scene shows. */
  step: 1 | 2 | 3;
  /** How long the scene stays before the next, in ms. */
  hold: number;
};

const W = 320, H = 240;

/** iPhone, Safari on iOS 26 in its compact layout: ··· at the bottom right, then Share, then Add to Home Screen. */
const IPHONE: Scene[] = [
  {tap: [278, 200], step: 1, hold: 1700},
  {tap: [196, 86], step: 1, hold: 1700},
  {tap: [180, 196], step: 2, hold: 1900},
  {tap: [282, 62], step: 3, hold: 1700},
  {tap: null, step: 3, hold: 2600},
];

/** Android, Chrome: ⋮ at the top right, then Add to home screen, then Install. */
const ANDROID: Scene[] = [
  {tap: [286, 34], step: 1, hold: 1700},
  {tap: [214, 134], step: 2, hold: 1800},
  {tap: [237, 160], step: 3, hold: 1700},
  {tap: null, step: 3, hold: 2600},
];

export function demoScenes(phone: Phone): readonly Scene[] {
  return phone === "iphone" ? IPHONE : ANDROID;
}

const INK = "var(--color-ink)";
const YARN = "var(--color-yarn-white)";
const TRACK = "var(--color-card-track)";
const GOLD = "var(--color-gold)";
const MUTED = "var(--color-muted-ink)";
/** The phone's own blue, for its system buttons, as the written steps' discs used. */
const SYSTEM = "#0A6CDB";
const FONT = {fontFamily: "var(--font-sans)", fontWeight: 600} as const;

/** One layer of the drawing, shown in some scenes; it rises or fades in as the phone's own would. */
function Layer({on, rise = 0, children}: {on: boolean; rise?: number; children: ReactNode}) {
  return (
    <g className="fge-hs-layer" data-on={on} style={{"--hs-rise": `${rise}px`} as CSSProperties}>
      {children}
    </g>
  );
}

function Row({x, y, w, label, gold = false, icon}: {x: number; y: number; w: number; label: string; gold?: boolean; icon?: ReactNode}) {
  return (
    <g>
      {gold && <rect style={{fill: GOLD}} x={x + 4} y={y + 3} width={w - 8} height={30} rx={11} />}
      <text x={x + 16} y={y + 23} fontSize={13} style={{...FONT, fill: INK}}>{label}</text>
      {icon && <g transform={`translate(${x + w - 30} ${y + 7})`} style={{stroke: INK, fill: "none"}} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">{icon}</g>}
    </g>
  );
}

const shareIcon = <><path d="M11 2.5v10M7 6.2 11 2.5l4 3.7" /><path d="M5 10v7.5h12V10" /></>;
const plusSquare = <><rect x="3" y="3" width="16" height="16" rx="3" /><path d="M11 7.5v7M7.5 11h7" /></>;

/** The app's red page with its knitted gift, as the browser shows it. */
function Page({top}: {top: number}) {
  return (
    <g>
      <rect style={{fill: "var(--color-sweater-red)"}} x={0} y={0} width={W} height={H} />
      <g transform={`translate(126 ${top})`}>
        <KnitSvg bitmap={MOTIFS.gift} cell={4} colors={{"#": YARN, o: GOLD}} />
      </g>
      <rect style={{fill: YARN}} x={70} y={top + 74} width={180} height={10} rx={5} opacity={0.9} />
      <rect style={{fill: YARN}} x={96} y={top + 92} width={128} height={8} rx={4} opacity={0.55} />
    </g>
  );
}

/** The home screen, with the gift icon popping in at the end of a row of other apps. */
function HomeScreen({on, appName, top}: {on: boolean; appName: string; top: number}) {
  const second = top + 72;
  const slots = [[40, top], [104, top], [168, top], [232, top], [40, second], [104, second], [168, second]];
  return (
    <Layer on={on}>
      <rect style={{fill: "var(--color-pine)"}} x={0} y={0} width={W} height={H} />
      {slots.map(([x, y]) => <rect style={{fill: YARN}} key={`${x}.${y}`} x={x} y={y} width={48} height={48} rx={12} opacity={0.22} />)}
      <g className="fge-hs-icon" data-on={on}>
        <circle cx={256} cy={second + 24} r={34} style={{fill: "none", stroke: GOLD}} strokeWidth={3} className="fge-hs-halo" />
        <image href="/gift-192.png" x={232} y={second} width={48} height={48} style={{clipPath: "inset(0 round 12px)"}} />
        <text x={256} y={second + 66} fontSize={11} textAnchor="middle" style={{...FONT, fill: YARN}}>{appName}</text>
      </g>
    </Layer>
  );
}

function IphoneDrawing({scene, labels}: {scene: number; labels: DemoLabels}) {
  return (
    <>
      <Page top={50} />
      {/* Safari's floating bar: back, the address, and ··· */}
      <g>
        <circle style={{fill: YARN}} cx={34} cy={200} r={18} />
        <path d="M37 192l-8 8 8 8" style={{stroke: INK, fill: "none"}} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
        <rect style={{fill: YARN}} x={60} y={182} width={190} height={36} rx={18} />
        <rect style={{fill: MUTED}} x={110} y={197} width={90} height={7} rx={3.5} opacity={0.5} />
        <circle style={{fill: YARN}} cx={278} cy={200} r={18} />
        <g style={{fill: INK}}><circle cx={270} cy={200} r={2.3} /><circle cx={278} cy={200} r={2.3} /><circle cx={286} cy={200} r={2.3} /></g>
      </g>
      {/* ···'s menu, rising from the button */}
      <Layer on={scene === 1} rise={10}>
        <rect style={{fill: YARN}} x={118} y={58} width={186} height={118} rx={18} />
        <Row x={118} y={66} w={186} label={labels.share} gold icon={shareIcon} />
        <Row x={118} y={102} w={186} label={labels.bookmark} />
        <Row x={118} y={136} w={186} label={labels.find} />
      </Layer>
      {/* the share sheet */}
      <Layer on={scene === 2} rise={60}>
        <rect style={{fill: YARN}} x={0} y={40} width={W} height={H} rx={22} />
        <rect style={{fill: MUTED}} x={140} y={48} width={40} height={5} rx={2.5} opacity={0.4} />
        {[52, 112, 172, 232].map((x) => <circle style={{fill: TRACK}} key={x} cx={x + 18} cy={84} r={18} />)}
        <rect style={{fill: TRACK}} x={16} y={116} width={288} height={110} rx={16} />
        <Row x={16} y={118} w={288} label={labels.copy} />
        <Row x={16} y={150} w={288} label={labels.bookmark} />
        <Row x={16} y={182} w={288} label={labels.addHome} gold icon={plusSquare} />
      </Layer>
      {/* Add to Home Screen: the name, Open as Web App, and Add */}
      <Layer on={scene === 3} rise={30}>
        <rect style={{fill: YARN}} x={0} y={0} width={W} height={H} />
        <text x={22} y={67} fontSize={13} style={{...FONT, fill: SYSTEM}}>{labels.cancel}</text>
        <text x={298} y={67} fontSize={14} textAnchor="end" style={{fill: SYSTEM, ...FONT, fontWeight: 800}}>{labels.add}</text>
        <rect style={{fill: TRACK}} x={16} y={84} width={288} height={66} rx={16} />
        <image href="/gift-192.png" x={30} y={93} width={48} height={48} style={{clipPath: "inset(0 round 12px)"}} />
        <text x={92} y={122} fontSize={14} style={{...FONT, fill: INK}}>{labels.appName}</text>
        <rect style={{fill: TRACK}} x={16} y={160} width={288} height={46} rx={16} />
        <text x={32} y={188} fontSize={13} style={{...FONT, fill: INK}}>{labels.webApp}</text>
        <rect style={{fill: INK}} x={250} y={171} width={40} height={24} rx={12} />
        <circle style={{fill: YARN}} cx={278} cy={183} r={9} />
      </Layer>
      <HomeScreen on={scene === 4} appName={labels.appName} top={70} />
    </>
  );
}

function AndroidDrawing({scene, labels}: {scene: number; labels: DemoLabels}) {
  return (
    <>
      <Page top={80} />
      {/* Chrome's address bar and ⋮ */}
      <g>
        <rect style={{fill: "var(--color-pin-slot-red)"}} x={0} y={0} width={W} height={66} />
        <rect style={{fill: YARN}} x={18} y={16} width={242} height={36} rx={18} />
        <rect style={{fill: MUTED}} x={40} y={31} width={110} height={7} rx={3.5} opacity={0.5} />
        <g style={{fill: YARN}}><circle cx={286} cy={26} r={2.4} /><circle cx={286} cy={34} r={2.4} /><circle cx={286} cy={42} r={2.4} /></g>
      </g>
      {/* ⋮'s menu, dropping from the corner */}
      <Layer on={scene === 1} rise={-10}>
        <rect style={{fill: YARN}} x={112} y={14} width={196} height={140} rx={16} />
        <Row x={112} y={24} w={196} label={labels.newTab} />
        <Row x={112} y={60} w={196} label={labels.bookmarks} />
        <Row x={112} y={118} w={196} label={labels.addHomeAndroid} gold />
      </Layer>
      {/* Install app */}
      <Layer on={scene === 2} rise={16}>
        <rect style={{fill: "rgba(40, 6, 10, 0.55)"}} x={0} y={0} width={W} height={H} />
        <rect style={{fill: YARN}} x={28} y={36} width={264} height={146} rx={22} />
        <text x={48} y={68} fontSize={15} style={{fill: INK, ...FONT, fontWeight: 800}}>{labels.installTitle}</text>
        <image href="/gift-192.png" x={48} y={82} width={40} height={40} style={{clipPath: "inset(0 round 10px)"}} />
        <text x={100} y={107} fontSize={13} style={{...FONT, fill: INK}}>{labels.appName}</text>
        <text x={168} y={165} fontSize={13} textAnchor="end" style={{...FONT, fill: SYSTEM}}>{labels.cancel}</text>
        <rect style={{fill: SYSTEM}} x={194} y={144} width={86} height={32} rx={16} />
        <text x={237} y={165} fontSize={13} textAnchor="middle" style={{fill: "#fff", ...FONT, fontWeight: 700}}>{labels.install}</text>
      </Layer>
      <HomeScreen on={scene === 3} appName={labels.appName} top={34} />
    </>
  );
}

/** The drawing at one scene. The finger glides to the scene's target, presses, and the phone answers. */
export function HomeScreenDemo({phone, scene, labels, label}: {phone: Phone; scene: number; labels: DemoLabels; label: string}) {
  const scenes = demoScenes(phone);
  const tap = scenes[scene]?.tap;
  const id = `fge-hs-${phone}`;
  // Only the part of the phone the steps use: Safari's bar is at the bottom, so the iPhone is drawn from the
  // middle down and fades out at the top; Chrome's is at the top, so the Android phone fades out at the bottom.
  const bottom = phone === "iphone";
  const w = W + 16, h = H + 8, r = 34;
  const outer = bottom
    ? `M0 0V${h - r}a${r} ${r} 0 0 0 ${r} ${r}H${w - r}a${r} ${r} 0 0 0 ${r} -${r}V0Z`
    : `M0 ${h}V${r}a${r} ${r} 0 0 1 ${r} -${r}H${w - r}a${r} ${r} 0 0 1 ${r} ${r}V${h}Z`;
  const screen = bottom
    ? `M0 -8V${H - 26}a26 26 0 0 0 26 26H${W - 26}a26 26 0 0 0 26 -26V-8Z`
    : `M0 ${H + 8}V26a26 26 0 0 1 26 -26H${W - 26}a26 26 0 0 1 26 26V${H + 8}Z`;
  // the bezel alone, so the fading screen shows the ground behind it rather than darkening into the frame
  const inner = bottom
    ? `M8 0V${H - 26}a26 26 0 0 0 26 26H${W - 18}a26 26 0 0 0 26 -26V0Z`
    : `M8 ${h}V34a26 26 0 0 1 26 -26H${W - 18}a26 26 0 0 1 26 26V${h}Z`;
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${w} ${h}`} className="fge-hs block h-auto w-full max-w-[300px] overflow-visible"
      data-phone={phone} data-scene={scene}>
      <defs>
        <linearGradient id={`${id}-fade`} x1="0" y1={bottom ? "0" : "1"} x2="0" y2={bottom ? "1" : "0"}>
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.2" stopColor="#fff" stopOpacity="1" />
        </linearGradient>
        <mask id={`${id}-mask`} maskContentUnits="objectBoundingBox"><rect width="1" height="1" fill={`url(#${id}-fade)`} /></mask>
        <clipPath id={`${id}-screen`}><path d={screen} /></clipPath>
      </defs>
      <g mask={`url(#${id}-mask)`}>
      <path d={`${outer}${inner}`} fillRule="evenodd" style={{fill: INK}} />
      <g transform={bottom ? "translate(8 0)" : "translate(8 8)"} clipPath={`url(#${id}-screen)`} aria-hidden="true">
        {phone === "iphone" ? <IphoneDrawing scene={scene} labels={labels} /> : <AndroidDrawing scene={scene} labels={labels} />}
        <g className="fge-hs-finger" data-on={Boolean(tap)}
          style={{transform: `translate(${tap?.[0] ?? W / 2}px, ${tap?.[1] ?? H / 2}px)`}}>
          {/* keyed by scene, so each scene's press plays once */}
          {/* a fingertip: a soft white disc with an ink ring, clear on the red page, the yarn sheet and a gold row */}
          <g key={scene} className="fge-hs-press">
            <circle r={19} style={{fill: "none", stroke: YARN}} strokeWidth={3} />
            <circle r={16} style={{fill: "rgba(255, 255, 255, 0.5)", stroke: INK}} strokeWidth={2.5} />
          </g>
        </g>
      </g>
      </g>
    </svg>
  );
}
