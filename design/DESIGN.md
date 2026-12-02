---
name: Family Gift Exchange v2, The good sweater
description: A sweater-red phone app knitted in real wool. A faintly knitted ground lit from the top, felted panels whose colour says what they are, stitched lettering shaded stitch by stitch for names, numbers and moments, and one reveal where your person unravels out of a knitted gift.
colors:
  sweater-red: "#A9182B"
  pin-slot-red: "#7E0F1F"
  yarn-white: "#FFF7EC"
  snow-white: "#FFFFFF"
  pine: "#0E4A31"
  pine-tone: "#1A6646"
  gold: "#EDB43E"
  ink: "#23171A"
  muted-ink: "#6A5A57"
  gold-ink: "#4A3410"
  pale-pine: "#D3E6DC"
  oxblood: "#3E0B16"
  oat-rose: "#EBDCD7"
  danger: "#A61B29"
  line: "#E9DAC6"
  card-info: "#FFFBF5"
  card-info-low: "#F8EDDF"
  card-next: "#F4C35A"
  card-next-low: "#E6A936"
  card-mine: "#186343"
  card-mine-low: "#0F4A31"
  card-taken: "#F1E5E1"
  card-taken-low: "#E6D5CF"
  card-track: "#F0E3D1"
  card-track-next: "#D69B2C"
  card-track-mine: "#1C6345"
  card-track-taken: "#DCC8C2"
  on-ground: "rgba(255, 246, 236, 0.15)"
  sheet-scrim: "rgba(40, 6, 10, 0.55)"
typography:
  title:
    fontFamily: "Familjen Grotesk, system-ui, sans-serif"
    fontSize: "34px"
    fontWeight: 700
    lineHeight: "38px"
    letterSpacing: "-0.03em"
  sheet-title:
    fontFamily: "Familjen Grotesk, system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 700
    lineHeight: "32px"
    letterSpacing: "-0.02em"
  section:
    fontFamily: "Familjen Grotesk, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 700
    lineHeight: "27px"
    letterSpacing: "-0.01em"
  card-title:
    fontFamily: "Familjen Grotesk, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 700
    lineHeight: "26px"
    letterSpacing: "0"
  item-title:
    fontFamily: "Familjen Grotesk, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: "26px"
    letterSpacing: "0"
  button:
    fontFamily: "Familjen Grotesk, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: "26px"
    letterSpacing: "0"
  lead:
    fontFamily: "Familjen Grotesk, system-ui, sans-serif"
    fontSize: "19px"
    fontWeight: 400
    lineHeight: "27px"
    letterSpacing: "0"
  row-title:
    fontFamily: "Familjen Grotesk, system-ui, sans-serif"
    fontSize: "19px"
    fontWeight: 600
    lineHeight: "27px"
    letterSpacing: "0"
  body:
    fontFamily: "Familjen Grotesk, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 400
    lineHeight: "25px"
    letterSpacing: "0"
  body-strong:
    fontFamily: "Familjen Grotesk, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 600
    lineHeight: "25px"
    letterSpacing: "0"
  tab:
    fontFamily: "Familjen Grotesk, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 500
    lineHeight: "22px"
    letterSpacing: "0"
  label:
    fontFamily: "Familjen Grotesk, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 700
    lineHeight: "16px"
    letterSpacing: "0.1em"
  keypad:
    fontFamily: "Familjen Grotesk, system-ui, sans-serif"
    fontSize: "30px"
    fontWeight: 400
    lineHeight: "32px"
    letterSpacing: "0"
rounded:
  pill: "999px"
  sheet: "34px"
  card: "26px"
  item: "22px"
  key: "24px"
  track: "22px"
  pin-slot: "22px"
  picture: "14px"
  app-icon: "13px"
spacing:
  xs: "4px"
  sm: "8px"
  card-gap: "12px"
  card-pad-item: "16px"
  edge: "20px"
  card-pad: "20px"
  group: "24px"
  bottom: "34px"
components:
  card:
    backgroundColor: "{colors.card-info}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "20px"
    width: "350px"
  card-next:
    backgroundColor: "{colors.card-next}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "18px 20px 20px"
  card-mine:
    backgroundColor: "{colors.card-mine}"
    textColor: "{colors.snow-white}"
    rounded: "{rounded.card}"
    padding: "18px 18px 18px 20px"
  item:
    backgroundColor: "{colors.card-info}"
    textColor: "{colors.ink}"
    typography: "{typography.item-title}"
    rounded: "{rounded.item}"
    padding: "16px"
    width: "350px"
  item-taken:
    backgroundColor: "{colors.card-taken}"
    textColor: "{colors.ink}"
    rounded: "{rounded.item}"
    padding: "16px"
  track:
    backgroundColor: "{colors.card-track}"
    rounded: "{rounded.track}"
    padding: "12px 16px"
  button-ground:
    backgroundColor: "{colors.yarn-white}"
    textColor: "{colors.oxblood}"
    typography: "{typography.button}"
    rounded: "{rounded.pill}"
    height: "64px"
    padding: "0 24px"
  button-outline:
    textColor: "{colors.snow-white}"
    typography: "{typography.button}"
    rounded: "{rounded.pill}"
    height: "60px"
    padding: "0 24px"
  button-card:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.snow-white}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.pill}"
    height: "52px"
    padding: "0 24px"
  button-small:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.snow-white}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.pill}"
    height: "48px"
    padding: "0 18px"
  button-danger:
    backgroundColor: "{colors.danger}"
    textColor: "{colors.snow-white}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.pill}"
    height: "56px"
  text-link:
    typography: "{typography.body}"
    height: "48px"
  tab-bar:
    backgroundColor: "rgba(46, 8, 15, 0.94)"
    rounded: "{rounded.pill}"
    height: "72px"
    padding: "8px"
  tab-active:
    backgroundColor: "{colors.yarn-white}"
    textColor: "{colors.oxblood}"
    typography: "{typography.tab}"
    rounded: "{rounded.pill}"
    height: "56px"
  back-button:
    backgroundColor: "{colors.on-ground}"
    textColor: "{colors.snow-white}"
    rounded: "{rounded.pill}"
    size: "48px"
  sheet:
    backgroundColor: "{colors.yarn-white}"
    textColor: "{colors.ink}"
    typography: "{typography.sheet-title}"
    rounded: "{rounded.sheet}"
    padding: "12px 20px 34px"
  toast:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.snow-white}"
    typography: "{typography.body}"
    rounded: "{rounded.pill}"
    height: "60px"
  mode-banner:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.snow-white}"
    typography: "{typography.body-strong}"
    height: "56px"
  avatar:
    backgroundColor: "{colors.card-track}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    size: "48px"
  chip:
    backgroundColor: "{colors.card-track}"
    textColor: "{colors.ink}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.pill}"
    height: "48px"
  chip-picked:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.snow-white}"
    rounded: "{rounded.pill}"
    height: "48px"
  pin-slot:
    backgroundColor: "{colors.pin-slot-red}"
    rounded: "{rounded.pin-slot}"
    width: "64px"
    height: "76px"
  keypad-key:
    backgroundColor: "rgba(255, 255, 255, 0.14)"
    textColor: "{colors.snow-white}"
    typography: "{typography.keypad}"
    rounded: "{rounded.key}"
    height: "64px"
---

# Design System: Family Gift Exchange v2, The good sweater

## Overview

This rulebook describes the target product experience. See [implementation coverage](../docs/architecture.md#design-system) for current screen and component coverage.

**Creative North Star: "The Family Sweater"**

The app is one Christmas sweater the family knits together, and it is a good sweater: real wool rather than a flat print of one. The ground is sweater red knitted in a faint stockinette, lit from the top. Everything you read and press sits on felted panels: borderless cards with 26px corners, each in one of the sweater's yarns, lit along their top lip and lifted off the wool by a soft shadow, and the yarn says what the card is. Only a few things are stitched, drawn as real V-shaped knit stitches, each stitch catching the light on its own: the countdown, a greeting, your person's name, and the pictures of the season (snowflake, gift, lock, tree). Everything else is plain, readable Familjen Grotesk.

The captain chose this look ("The good sweater") over the flat one, which read as construction paper: every word extra bold, surfaces without light, black pills as the heaviest marks on every screen, and lettering drawn as flat white V shapes. Depth now comes from light and material, never from a border: the captain called the earlier cuffed card "ai slop because of the border", so cards still have no border, cuff or edge band.

The density is low and calm, built for Rosa, 64, on her iPhone. Each screen has one clear next step. The one authored moment is the reveal: you hold the knitted gift, it unravels row by row, the yarn knits your person's name stitch by stitch, and the ground turns pine. After that, the name stays knitted on a pine "pass" at the top of Home and Family, the way a boarding pass stays on top in Apple Wallet.

**Key characteristics:**
- A wool ground: sweater red, lit from the top. Pine wool only for what only you may see.
- Felted panels; colour carries meaning, and words always say it too.
- One type scale, one 20px edge, one icon set, one sheet, one toast, one mode banner.
- Stitched lettering only for names, numbers and moments.
- Depth from light: lit top lips and soft shadows tinted by the ground. No borders, cuffs or edge bands.
- No hard black: actions are a lit ink, the tab bar an oxblood material with a cream lens.
- Motion behaves like yarn: rows unravel, stitches knit, tags swing on a strand.

## Colors

A three-yarn Christmas sweater (red, pine, gold), yarn white, and a warm ink. Every other value serves one job. [`tests/unit/contrast.test.ts`](../tests/unit/contrast.test.ts) measures every text pairing below against the lightest and darkest point of the material it sits on, knit included: at least 4.5:1 for sentences, 3:1 for large text.

### The wool ground
The ground is knitted: a stockinette tile of one V (two leaves) per 10 by 9.2px stitch, in 5% white on red and 7% pale green on pine, so the knit is felt rather than read. It is lit from the top: a soft light falls over the first screen (`--wool-*-light`), the wool settles from its top tone through its own colour to its low tone by the bottom of the first screen, and stays there (`--wool` in [`tokens.css`](../src/styles/tokens.css)).

| Ground | Top | Its colour | Low | White on it, at its lightest (under the light, on a leaf of the knit) |
|---|---|---|---|---|
| **Sweater Red**: almost every screen | #B41C30 | #A9182B | #8E1428 | 4.9:1 |
| **Pine**: only what only you may see (the revealed name, your person's page, asking your person) | #135C3E | #0E4A31 | #093624 | 4.9:1 |

- **Pin Slot Red** (#7E0F1F): empty PIN slots, a well pressed into the red.
- A screen paints its own wool (`.fge-ground`), and the page around the column paints the same wool behind it, so the ground stays whole when a screen moves. The bars of the browser follow the top of the ground.

### The felted panels (bound to Paper tokens `--card-*`)
Each panel runs from its lit top face (`--card-*`) to its shade (`--card-*-low`).

| Card | Top to shade | Means | Text |
|---|---|---|---|
| Information | #FFFBF5 to #F8EDDF | Everything that is not one of the others | Ink, muted #6A5A57 |
| Needs you | #F4C35A to #E6A936 | The one thing to do now. At most one per screen. | Ink, gold ink #4A3410 |
| Yours | #186343 to #0F4A31, knitted a size finer (7px) | Yours, or only you can see it: your person's pass, a gift you are getting, your wrapped gift | White, pale pine #D3E6DC |
| Taken | #F1E5E1 to #E6D5CF | Someone else is getting it | Ink, muted |

Each card has a track one step darker (`--card-track` #F0E3D1, `--card-track-next` #D69B2C, `--card-track-mine` #1C6345, `--card-track-taken` #DCC8C2) for notes, fields, chips and inner rows, pressed into the felt. Radius tokens: `--card-radius` 26px, `--card-radius-item` 22px.

### The lit materials
- **Ink** (#23171A): all text on yarn white and gold. As a material it is lit from above (#3C2A2E to #1F1517, a light top lip, a short soft shadow): primary in-card buttons, selected chips and switches, ticks, discs, toasts and the mode banner. Never flat black.
- **Cream** (#FFFDF9 to #F2E5D3, raised): the big button on the ground, its label **Oxblood** (#3E0B16); the tab bar's lens; avatars and white discs on the ground; filled PIN slots.
- **The tab bar**: oxblood glass, 94% (rgba(46, 8, 15, 0.94)) over the wool with a 20px blur, lit along its top; its labels yarn white.
- **Snow White** (#FFFFFF): text on red and pine, the knob of a switch.
- **Gold Ink** (#4A3410) and **Pale Pine** (#D3E6DC): secondary text on gold and on pine, tinted from their card's own hue.
- **Danger** (#A61B29): only for "Sign out everywhere" and "Yes, take Beto out".
- **The budget measure**: a 100 by 10px track pressed into the felt, with a red mark at $50. Under budget it fills ink and says "of $50"; over budget it fills gold and says "Over $50" in gold ink. It is a heads-up for the giver, never a red alarm.
- **Sheet Scrim** (rgba(40, 6, 10, 0.55)): the red-tinted veil behind sheets.

### Named rules
**The Colour Means Something Rule.** Gold is the one thing to do now, and there is at most one gold surface per screen. Pine is yours or only-you. Rose is taken by someone else. Everything else is yarn white. Words always say it too ("Someone is getting this", "Only you can see this").

**The Neutral Means Neutral Rule.** Selection, ticks, switches and avatars are ink, cream or track tone, never pine or gold. A picked size chip is the lit ink. An avatar is an ink initial on a soft disc. This keeps pine and gold meaning only what the rule above says.

**The Pine Means Private Rule.** The ground turns pine only for what only you may see.

**The Light From Above Rule.** Everything is lit from the same place: the ground brightest at the top, every panel and button with a lit top lip and a soft shadow below it tinted by the ground it sits on (`--shade`), every stitch light at its top left and in shade at its bottom right. Nothing is lit from the side, and nothing glows.

## Typography

**Face:** Familjen Grotesk (with system-ui, sans-serif), self-hosted, weights 400 to 700: 400 for sentences, 600 for what you press and the main line of a row, 700 for titles. **Display:** the stitched alphabet, drawn by the knit renderer, not a font.

### The one scale
| Role | Size / weight / line | Use |
|---|---|---|
| Title | 34 / 700 / 38, -0.03em | One per screen ("My list", "Is this your phone?") |
| Sheet title | 28 / 700 / 32, -0.02em | The title of a sheet |
| Section | 22 / 700 / 27, -0.01em | A heading on the ground ("The rest of the family") and inside big cards |
| Card title | 20 / 700 / 26 | The main line of a card |
| Item title | 20 / 600 / 26 | The name of a gift |
| Button | 20 / 600 | Big pills on the ground |
| Lead | 19 / 400 / 27 | The sentence under a title |
| Row title | 19 / 600 / 27 | A row in a grouped card |
| Body | 18 / 400 / 25 | Every other sentence; 600 for status lines and small buttons |
| Tab | 17 / 500, 600 active | Tab labels ([compact layout](#accessibility)); also the system-styled Face ID label |
| Label | 13 / 700 caps / +0.1em | Only Home's season label and list counts ("4 THINGS") |
| Keypad | 30 / 400 | PIN digits |

Use the named typography utilities in [`src/styles/tokens.css`](../src/styles/tokens.css). Text must remain readable when enlarged; allow wrapping and growth rather than shrinking it to fit.

### The stitched alphabet

The supported glyphs and their grid live in [`STITCHED_ALPHABET`](../src/components/ui/knit/knit.ts). `StitchedText` and `UnravelReveal` display names with unsupported characters in bold type instead. Extend that alphabet on the same grid when adding more stitched letters. It includes "¡" and the comma, so the Spanish greetings stitch as "¡HOLA, ROSA!" and "¡TODO LISTO!".

- **Cells in use:** 10.5px for the Home countdown, 10px for greetings ("HI ROSA!", "ALL SET!"), 11.5px for the revealed name, 7.5px for the name on your person's page, 6.4px on the pass, 8.5px for "TODAY".
- **Colour:** yarn white on red or pine, each stitch shaded on its own (see [Knit renderer](#knit-renderer)). Never ink, never on a yarn-white or gold card.

### Named rules
**The 18px Floor Rule.** Every sentence is 18px or more. Only labels and tabs go smaller; see [The one scale](#the-one-scale) and [Accessibility](#accessibility) for their sizes.

**The Weight Carries Rank Rule.** Hierarchy comes from weight before size: titles at 700 over sentences at 400. Never set a sentence bold to make it louder.

**The Stitched Moments Rule.** Stitches are for names, numbers and moments. Never for instructions, buttons, labels or avatars.

**The No Eyebrows Rule.** No small caps line sits above a heading. The round-3 poster corners ("NO PEEKING", "KEEP IT SECRET") are gone from every screen; the only label is Home's season, beside your avatar.

## Layout

The reference frame is 390 by 844. The measurements below describe that regular phone layout; see [Accessibility](#accessibility) for enlarged-text reflow. The web shell is a fluid phone column; its width limit and safe-area insets are defined in [`src/styles/tokens.css`](../src/styles/tokens.css).

- **One edge:** everything sits 20px from the screen edge: titles, cards, buttons, sheets' content. Cards are 350px wide at the reference width and adapt with the viewport.
- **Rhythm:** a 4px base. 8px inside a group, 12px between cards, 24px between groups and before a section heading, 16px under a heading.
- **Top:** the phone owns the status bar; the shell respects its safe area. The screen's top row is Home's season label and avatar, a step bar in onboarding and setup, or a back row on pushed pages. On every screen the ground lies behind the status bar, so content scrolling up passes under the ground, never under the clock or the Dynamic Island. Once the page has scrolled, the ground also fades out beneath the status bar by the `statusFade` spacing token in [`design.json`](design.json), capped at the top safe-area height; at rest that fade is off, so every first row keeps a crisp edge. With reduced motion the fade appears without a transition. The full-screen QR and print-card previews use the same treatment inside their dialogs, each responding to its own scroll position. See `StatusEdge` in [`app-chrome.tsx`](../src/components/ui/app-chrome.tsx) and `.fge-status-edge` in [`ui.css`](../src/styles/ui.css). Where there is no status bar to clear (a safe area of 0) it is nothing. Focus and scrolling stop clear of the ground and its fade. Onboarding steps receive the same protection in Safari and from the home-screen icon.
- **Bottom:** at rest, the main action sits 34px above the bottom, over the home indicator. Tab screens keep content clear of the floating tab bar (72px, 26px from the bottom). The shared shell fits the screen into the height left after safe areas, tab clearance and any mode banner, so short content does not force scrolling.
- **Short forms on one screen:** a form you fill in once, such as starting a family, comes in short steps, one screen each, never one long form behind a bar of buttons (see [Join and return](../README.md#join-and-return) for the steps). Its knitted picture takes the height the title, fields and buttons leave: it shrinks on a short phone and steps aside when the form needs the room. Its buttons are never a bar over the form: they sit at the bottom when everything fits and follow the form when it cannot (a small phone, Spanish, the largest text size), so no card is cut off under them. While a field is typed into on a touch phone, the picture and the lead step aside. The shared fit-screen boundary follows `window.visualViewport.height` and `offsetTop` on resize and scroll, keeping the page aligned with the visible area while root scrolling is locked at the top. The main button stays visible; content scrolls within the remaining room only when it cannot fit. The lock and viewport sizing are released on blur, keyboard closure and unmount. When the layout width changes, the keyboard-closure baseline updates to the current layout height so dismissal releases the lock after rotation. The browser test keeps the layout viewport unchanged while dispatching visual-viewport events and checks root scroll extent, root bounds relative to the visual viewport's height and origin, attempted root scrolling, field/button visibility, and cleanup after blur, keyboard dismissal and rotation. Root `scrollHeight` retains the layout-viewport minimum required by [CSSOM View](https://drafts.csswg.org/cssom-view/#dom-element-scrollheight), even while locked; its raw value cannot equal the smaller visual height, so the test accounts for that floor and checks the bounds and lock separately. A final check on a real iPhone is still needed in Safari and from the home screen: open and close the keyboard, switch fields, drag while typing, rotate, and dismiss the keyboard without blurring to confirm that the title stays clear of the clock, no empty red appears below the button, the field and Continue remain visible with real safe areas, and normal scrolling returns after dismissal. A PIN is always made on the keypad, never in a text field. See the shared implementation in [`src/components/ui/screen.tsx`](../src/components/ui/screen.tsx) and [`src/components/ui/fit-viewport.tsx`](../src/components/ui/fit-viewport.tsx), and the model in [`tests/e2e/start-fit.spec.ts`](../tests/e2e/start-fit.spec.ts).
- **Home's header:** Home's countdown, with its date and place line, and the zigzag band under it stay put at the top while the cards scroll under them; the season and your avatar above scroll away. Focus stays clear of the header and of the tab bar. Below 300 CSS pixels wide or 480 CSS pixels tall, the header scrolls with the page; below 300 CSS pixels wide it also drops the band, so the first card starts on the first screen. It also scrolls away when its measured height, tab clearance and safe areas leave less than 40% of the viewport height for cards, such as a long place wrapping on a short portrait screen. This fallback removes the header-height contribution to scroll padding, retaining clearance for the status bar's ground and fade, and is reevaluated as the header or viewport resizes. See [`tests/e2e/largest-text.spec.ts`](../tests/e2e/largest-text.spec.ts) for the small iPhone and long place cases.
- **Ends:** scrolling past the top or bottom stops there; the screen never drags to show empty ground or cut off the header.
- **Spanish:** let it wrap onto more lines; never shrink it to fit.

## Navigation

- **Three tabs:** Home, My list, Family. The [tab bar](#the-tab-bar) is an oxblood material, 72px, 16px from each side; the active tab sits in a cream lens that springs across (340ms). Tabs crossfade (200ms); they never slide, and the bar stays put above them.
- **Pushed pages** (someone's list, your person, things I'm getting, settings) drop the tab bar and show a back row: a 48px disc and the name of the screen back goes to. An optional text link sits on the right, like an iOS navigation bar item ("Something wrong?", off for now). Swiping from the left edge goes back. The tab bar leaves with its screen as a page is pushed over it and comes back with it; see [Motion](#motion).
- **Back** names and returns to the preceding screen on the current trail: your person's list opened from Home says Home, the same list opened from Family says Family. The left-edge swipe uses the same destination. Revisiting a screen already on the trail, through either a link or Back, trims the trail to that screen and preserves its original way back, preventing loops. A tab starts the trail over; signing in, onboarding and other screens without tabs or a back destination clear it. When there is no preceding screen in memory (a direct link or a reload), or that screen has no registered name, Back uses the page's fallback parent. Starting or stopping helping someone, signing in as someone else, or changing language also starts over. See [`src/components/ui/back-trail.tsx`](../src/components/ui/back-trail.tsx) and [`tests/e2e/back-navigation.spec.ts`](../tests/e2e/back-navigation.spec.ts).
- **Entry screens** register their existing translated title so a page opened from them can name its way back. One-shot forms that only submit and redirect forward stay unnamed: after creating an exchange, Back from **Who's in** opens the saved exchange's editor, never the completed creation form. **Paste a link** is also an entry screen for **No link? Write it in yourself**, so the manual editor returns there; returning to My list after saving starts a fresh trail. See the `Screen.name` contract in [`src/components/ui/screen.tsx`](../src/components/ui/screen.tsx) and the creation and link-entry regressions in [`tests/unit/back-navigation.test.tsx`](../tests/unit/back-navigation.test.tsx).
- **Onboarding** is one guided flow: the knitted step bar names the current step and its number, the main button names the next step, and any back row names its destination. See [Join and return](../README.md#join-and-return) for the step order, skipped steps and back availability, and [`tests/e2e/onboarding-flow.spec.ts`](../tests/e2e/onboarding-flow.spec.ts) for the flow regressions.
- **You** (settings): your avatar at Home's top right. It holds things I'm getting, notices, sizes, language, Face ID, your phones, family activity, help and sign out. A gold dot on the avatar means something is new.
- **The organizer:** see [Home](../README.md#wishlists-and-gifts) for next-step cards and [Run an exchange](../README.md#run-an-exchange) for management controls.
- **No dead ends:** every screen a flow ends on has a way on into the app as its main action, even when the work there is not finished. Back rows stay above step bars, including the final setup step. When a screen has an alternative action, the outline pill sits above the main cream pill, so the way on is the one at the thumb. See [Run an exchange](../README.md#run-an-exchange) for the **Send keys** completion workflow.
- **Modes** (helping someone, practice family, preview as) show one lit ink banner under the status bar: icon, words, and a 48px button to leave.

## Components

### The felted panel (card)
26px corners (22px for gift items), 20px padding (16px for items). Each panel runs from its lit top face to its shade, with a 1px light along its top lip and a soft shadow below it (`--shadow-felt`; `--shadow-felt-gold` and `--shadow-felt-dark` for gold and pine), tinted by the ground it sits on. No border, no cuff, no edge band. Colour from the table above. Inner content uses the card's track tone for notes, fields, chips and grouped rows; tracks, unpicked chips and the budget measure are pressed into the felt (`--shadow-well`); grouped rows are separated by a 1.5px line (#E9DAC6 on yarn white). Cards never nest.

### The pass (your person)
A pine panel at the top of Home and Family: "You're giving to", the name stitched at 6.4px cells, a 48px raised cream disc with a chevron, then "Only you can see this" with a lock and the budget with a tag icon. A name too long for the room beside the disc scales its stitches down to fit, so it never runs off the card or pushes the screen sideways. Tapping it opens the exchange at its plain URL, straight onto your person's page once seen for the current draw. See [Motion](#motion) for opening and closing the pass.

### Your person's page
The one pine page for your person, wherever you open them: the end of the reveal on the exchange, the pass on Home or Family, or any direct visit or reload of the exchange after the person has been seen for the current draw. Returning from an answer opens the same page. First-time entry uses the reveal; an explicitly hidden person stays behind **Open your person**. Top to bottom: the back row (its "Something wrong?" link, which opened **Get a new person**, is off for now: see `NEW_PERSON_REQUESTS` in `src/server/draw/features.ts`), "You're giving to" and the name stitched at 7.5px cells, "Only you can see this", a yarn-white card with their sizes and About me (each says so when there is nothing yet), any questions, then their list and the exchange's details. A list with things shows its count, the things against the budget, and **Open {name}'s wishlist** for marking what you are getting; asking sits at the bottom and opens [Questions](#questions) with them picked. An empty list is said once, by the gold card that asks for ideas, with no count and no link to an empty wishlist. The page and everything around it is pine wool to the edges: the page behind the column, past either end, under the scroll bar, and the browser's bars.

### Questions
The family board, reached from **Questions in the family** (a yarn-white row on Family under the pass: a raised message disc, the title, and the family's count with any new answers), Home's gold card, and asking on your person's page. Top to bottom: the back row, the title, one sentence that everyone sees every question and answer in their own language and nobody sees who asked, not even the organizer, and a muted line that closing the season clears them. Then, if a question waits on your list, one gold card: "About your list", "1 of N", the question at card-title size, the line that you won't know who asked and don't have to answer, a white answer field on the gold, **Send my answer**, and **Take this question off** (Undo in a toast). Your answered questions follow under "Questions on your list" with **Change my answer**. Everyone else's questions are grouped by person: their avatar and name as the heading, then one yarn-white card whose rows are the questions, each with its answer on a track or "{name} hasn't answered yet." in muted text, and "Answered today" with a check for a fresh answer. A question you asked carries a pine line with a lock, "You asked this · only you can see this"; nobody else's screen has it. No dates or times anywhere.

**Ask a question** (in the bottom actions) opens a sheet: "On whose list?" as choice chips (already picked when it came from a person's page), the lead naming whose answer everyone will see, the anonymity sentence in bold, question-idea chips, the field, and **Check how it reads**. The check replaces the sheet's content with "Check your question": the rewritten question on a track, the anonymity sentence again, **Post my question** and **Change it**; screen readers hear that nothing is posted yet. A failed check says nothing was posted and keeps the words. **Questions you asked**, from the account page, is the private list: a pine card per question ("On {name}'s list", the question, then "Waiting for {name}" with **Take it back**, or the answer), headed "Only you can see these".

A new question's notice names nobody and waits a random 5 to 15 minutes before it is due. The in-app notice shows once due. Each held notice sends a delayed Vercel Queues message; its private consumer delivers the family's due phone notices, normally within about a minute of the due time. This uses Vercel Pro without another account or service or frequent database polling. The existing daily job stays unchanged.

### Gift item
A 72px picture (14px corners, sitting on the felt with a hairline shadow), the item title, the store and price, then one of: a note on a track, a status line ("Someone is getting this"), an action ("I'm getting this", 48px lit ink pill), or a budget measure. On a claim, a knitted tag hangs from the card's top right on a yarn strand. When the title shares the picture's row, it reserves room for the tag; see [Accessibility](#accessibility) for stacked item cards.

**Add to my list too** uses a plus and an underlined 18px 600 text link in the card's ink, 12px clear under its other action (the claim pill, the status line, or the budget measure), whatever the card's tone. The **On your list too** row uses a muted check with an underlined **See it** at its right end. The copy form pairs a 72px picture tile with the store's link; an empty tile uses tone-on-tone knit with its camera disc. Its primary button is lit ink with a plus. See [Wishlists and gifts](../README.md#wishlists-and-gifts) for the copying workflow, editable fields and availability.

A link with missing preview details stays an ordinary yarn-white card on My list. Its missing-picture tile uses tone-on-tone knit with a raised cream camera disc, and its invitation to add details is muted text. See [Wishlists and gifts](../README.md#wishlists-and-gifts) for fallback names, photo actions, edit fields and the view on someone else's list.

### Adding a thing
See [Wishlists and gifts](../README.md#wishlists-and-gifts) for adding to a list and [Join and return](../README.md#join-and-return) for the onboarding choices. Do not read the clipboard automatically; the person initiates the paste.

### Buttons

Heights below are minimums. Labels wrap and pills grow on narrow cards.

- **On the ground:** raised cream pill (`material-cream`), 64px, oxblood 20px 600 label, optional 22px icon. One per screen.
- **Alternative on the ground:** transparent pill with a 2px border at 45% yarn white, 60px.
- **In a card:** lit ink pill (`material-ink`), 52px, 18px 600 label.
- **Small:** lit ink pill, 48px (row actions: Send, Nudge, I'm getting this).
- **Text link:** underlined, 18px 600, 48px tall.
- **Disabled:** the material goes flat: 15% cream on the ground with a 75% white label ("Waiting for Target…"), the track tone with a muted label in a card.
- **Danger:** #A61B29 pill, 56px, only inside a confirm sheet.
- **Discs:** 48px. On the ground 15% cream lit along its top (back); on a card or sheet the track tone (close); raised cream (the pass's chevron); lit ink or pine for a row's leading icon.
- **Pressed:** scale 0.97 and 6% darker, 120ms.

### Finish setting up
The gold **Finish setting up** card has its title beside a track-tone **Hide this** close disc when available, then three rows pressed into the card's track (`--card-track-next`), separated by its 1.5px lines running the track's width. Each row is a 32px tick and a 19px title; a done row is a lit ink tick and a single muted line. The first open row carries the card's one lit ink button under its title; other open rows show a chevron. Only the open home-screen row has a second line ("So notices reach you"). At the largest text size the title drops under the close disc and each row's words under its tick. See [Wishlists and gifts](../README.md#wishlists-and-gifts) for card eligibility, row actions and dismissal; the implementation is [`setup-card.tsx`](../src/app/[locale]/_home/setup-card.tsx).

### Sheets
Yarn white, lit along its top edge and casting a soft shadow up over the page, 34px top corners, a 40 by 5px grabber, a 28px title and a 48px close disc, content 20px in, 34px bottom padding, over the red-tinted scrim. They rise in 360ms on the page curve, follow your finger when dragged, and close past 30% of their height or on a flick; tapping the scrim, the close disc or Escape also closes. Sheets are for a short choice or a short form that keeps its context (edit, ask, confirm). A full task gets a page.

### Toasts
A lit ink pill, at least 60px high, with a gold icon, an 18px message and an optional gold "Undo" (48px target). It floats above the tab bar, or above the screen's own buttons, never over them. See [Accessibility](#accessibility) for long-message scrolling at enlarged text sizes. Undo replaces confirm dialogs for anything reversible: taking something off your list, adding something from someone else's list, "I'm getting this", putting **Finish setting up** away.

### The tab bar
An oxblood material over the wool (94%, a 20px blur, a light along its top and a deep soft shadow), 72px, 16px from each side and 26px above the home indicator. Labels are yarn white at 500; the active tab sits in a raised cream lens with an oxblood 600 label. At the largest text size it keeps its stacked layout ([Accessibility](#accessibility)).

### Bottom actions and Home's header
A screen's own bottom actions sit on the wool's low tone, and the content fades into it over 24px above them, so nothing ends at a hard edge. Home's countdown header is the ground itself at rest; once the cards start under it, its own patch of wool fades in behind it over the first 24px of scroll (and over the status bar), so the cards pass under the wool.

### The home-screen guide
Putting the app on the home screen is shown, not only told. A drawn phone in the app's own flat colours (an ink bezel, the red page with its knitted gift, yarn-white menus and sheets, the gift-on-green icon) plays the taps for the phone in hand: Safari on iOS 26 in its compact layout (**···** at the bottom right, then **Share**, **Add to Home Screen**, **Open as Web App** left on, **Add**), or Chrome on Android (**⋮**, **Add to home screen**, **Install**). Only the part of the phone the steps use is drawn: the iPhone from the middle down, fading out at the top; the Android phone from the top, fading out at the bottom. A soft white fingertip with an ink ring glides to each tap and presses; the row it lands on is gold, the one thing to do now. Under the drawing, the words of the step being drawn, then three 48px numbered discs (the current one ink) that show any step, and a pause disc. A screen reader gets all three steps as a list, and the drawing as one image with a short label. In a sheet the guide ends with a lit ink **I added it** (with a check) over a **Not now** text link; **I added it** turns the sheet into **Now open the gift**: the 72px gift-on-green icon above the title, one line of help, and **Got it**. See [Notifications](../README.md#notifications) for guide entry points and switching phones or browsers, and [Join and return](../README.md#join-and-return) for when onboarding skips it. The implementation lives in [`src/components/home-screen/`](../src/components/home-screen/).

### Inputs
- **PIN:** four 64 by 76px slots, each a well pressed into the red; a filled slot is raised cream with a stitched red dot. A refused PIN rings the slots gold and shows a gold card that names the problem ("That one is easy to guess"). Everyone makes a PIN this way: members joining, a replacement key, and the organizer starting a family.
- **Keypad:** 3 by 4 keys, 64px, 24px corners, 14% white lit along the top, digits only (no letters).
- **Fields:** 56px track-tone pills, 19px text.
- **Chips:** 48px; unpicked is pressed into the felt, picked is the lit ink. **Switch:** 56 by 34, a well when off, the lit ink when on; its knob casts a small shadow.

### Avatars
A soft disc with the person's initial in ink (Familjen Grotesk 700 at 44% of the size): track tone on a card, raised cream on the ground. 44 to 64px. Neutral on purpose, so colour keeps its meaning.

### Knit renderer
Each chart cell is a V of two lens-shaped leaves. Every yarn-white and gold stitch is drawn on its own and filled with its yarn's shading, light at its top left and in shade at its bottom right (`YarnPaints` in [`knit-svg.tsx`](../src/components/ui/knit/knit-svg.tsx), `--yarn-*` tokens), and the knitting stands a little off whatever it is knitted on (`--yarn-lift`, a two-step drop shadow tinted by the ground; pine-tinted on the pass). Motifs: snowflake, gift (with a gold ribbon), lock (gold body), tree, check, dot. Fair Isle bands (zigzag on Home at 4.6px cells, trees on the greeting, snowflake under the revealed name) run full bleed and never carry text. Tone-on-tone knit stays flat and appears only on the missing-picture tile, the loading tile, and the claim tag.

### Iconography
One set: line icons on a 24px grid, round caps and joins, 2.2 to 2.4 stroke, 20 to 24px. White on the ground, ink or pine on cards. Pair icons with words, except the back and close discs, which are 48px targets; placement follows the [enlarged-text reflow rules](#accessibility). Seasonal pictures are knit motifs, never line icons.

## Motion

Interface motion is quick and explains where you went; the moments are slow and physical.

### Moving between screens

Every move from one screen to another is one motion, drawn the same way everywhere, so the app feels like one place: one curve, cubic-bezier(0.32, 0.72, 0, 1) (iOS's own sheet curve), and three lengths. Going deeper and coming back mirror each other exactly. The move is chosen where the person asks for it (a tap, a submit, a swipe), so it plays the same however long the server takes. Cards and stitched words present when the screen arrives do not replay their entrances, including on a fallback crossfade; content inserted later still animates. The motion uses only movement, fading, clipping and dimming, never a colour of its own, so it carries over to any look.

| Move | When | Motion |
|---|---|---|
| Push | Going deeper: a person's list, settings, a new item | 360ms. The page comes in from the right; the screen under it slides 30% left and dims to 80%. A tab root's tab bar leaves with it. |
| Back | The back row and actions that explicitly return to a parent screen | The exact mirror of push, 360ms. |
| Open | A card that stands for a page: the pass into your person's page | 360ms. The page grows out of the card: it starts in the card's place and shape, fades in over the card in the first 40%, then opens to the whole screen while the screen behind dims. |
| Close | Back from a page a card opened, to the screen the card is on | The mirror of open: the page shrinks back into the card and fades into it over the last 40%. The destination must still contain the matching pass, fully visible; otherwise back is the mirror of push. The opening record distinguishes query screens such as Answer and is retired after a close or any other completed departure from that page, so a later visit cannot reuse it. |
| Swipe | Letting go of a left-edge swipe past 120px or on a flick | Back, carried on from where the finger left the page: the page slides out the rest of the way while the screen under it comes in, in the time the rest of the way takes. Until the screen under it is ready, the page stays where the finger left it. |
| Step | The next step of a flow: setup's five steps, a member's onboarding, the reveal to your person's page, drawing names to the seal | 300ms. The content moves 28px left and crossfades; the step bar moves separately, gliding between its old and new position and size on the same page curve and duration, while the strip just finished knits up on it. Going to the step before is its mirror. |
| Tab | Switching tabs | A 200ms crossfade, the new tab over the old; the tab bar stays put above both. Tabs never slide. |
| Fade | Screens that are not above or beside each other: signing in to Home, finishing onboarding or Send keys, Face ID on to setup | The same 200ms crossfade. |
| None | The browser's own back and forward | No motion: Safari has already animated its swipe. |

- **One screen at a time.** The tab bar and the step bar are the only parts that are not the screen's own; everything else (back row, banners inside the screen, the bottom actions) moves with its screen.
- **The ground turns with the move.** Going to or from a pine screen, the ground under the status bar and the home indicator turns in the same 360ms instead of switching before the page has moved.
- **While a move plays** the screens are drawn by the move and do not take taps; a left-edge swipe started then still goes back. Move styles stay in place until playback completes or is cancelled, even if it outlasts the nominal duration.
- See [`src/components/ui/motion/page-motion.ts`](../src/components/ui/motion/page-motion.ts) for the moves, `AppLink`'s `transition` for choosing one, and [`tests/e2e/page-moves.spec.ts`](../tests/e2e/page-moves.spec.ts).

### Everything else

| Motion | Timing | Easing |
|---|---|---|
| Sheet | rises 360ms, scrim fades in 300ms; closes 280ms | cubic-bezier(0.32, 0.72, 0, 1), both ways |
| Press | scale 0.97, 120ms | cubic-bezier(0.2, 0.8, 0.2, 1) |
| Cards arriving | rise 14 to 16px and fade, 340 to 380ms, 60 to 80ms apart, capped at 5; see [Moving between screens](#moving-between-screens) for arrival suppression | cubic-bezier(0.2, 0.8, 0.2, 1) |
| Toast | rises 16px in 280ms; stays 2.6s, or 5s with Undo | cubic-bezier(0.2, 0.8, 0.2, 1) |
| Stitched words | knit in one stitch every 5 to 7ms, bottom row first, alternating direction; each stitch pops from 20% in 220ms; see [Moving between screens](#moving-between-screens) for arrival suppression | cubic-bezier(0.3, 1.6, 0.5, 1) |
| Step bar | a finished strip knits up, 14ms a stitch, each stitch taking its shaded yarn in one step; the next strip lights gold | linear |
| Home's header | its wool fades in over the first 24px of scroll, tied to the scroll rather than to time | linear, scroll-driven |
| Home-screen guide | each scene holds 1.7 to 2.6s; the fingertip glides 560ms, then presses (scale 0.72, 360ms); menus and sheets rise in 320ms; the icon pops in 520ms and a gold halo rings out | glide: the `ease-page` token in [design.json](design.json); rise: cubic-bezier(0.2, 0.8, 0.2, 1); pop: cubic-bezier(0.3, 1.6, 0.5, 1) |

**The reveal** (press and hold the gift; it owns the screen, so the step bar fades away):
1. Holding pulls the yarn at the cadence defined by the [`unravel` motion token](design.json). The loose end, curled up to its gold ring at the top right, is drawn off the right edge in 320ms and the strand runs from there to the row being pulled. Its end works along the top row stitch by stitch, then turns down to the next and comes back, the way the gift was knitted; each stitch it reaches lifts into the strand, fading out before the lift finishes. The gift leans a few pixels toward the pull and springs back when you let go. Letting go, moving focus away from the gift, or switching away from the window stops the hold, keeps pulled stitches pulled, and lets the strand sag. The heading says "Keep holding", then "Keep watching".
2. The strand is crinkled the way unravelled yarn is, with twist marks along it; the crinkle travels out while you pull and back in while it knits. Taut, it runs nearly straight with a small sway; slack, it sags and sways more.
3. The yarn end glides from the last stitch of the gift to the first stitch of the name in 320ms, then the name knits in, one stitch every 7.5ms, with the yarn end on the stitch being made. When it is done the strand draws back off the right edge in 420ms.
4. The ground turns to pine wool in 700ms on cubic-bezier(0.4, 0, 0.2, 1), spreading out from the last stitch like a dye; "You're giving to", two snowflakes, "Only you can see this" and the snowflake band arrive between 350 and 780ms; the button rises at 950ms. Once the dye has spread the whole screen is pine to its edges. On the exchange, the button opens [your person's page](#your-persons-page); onboarding's continuation follows [Join and return](../README.md#join-and-return).
- **One screen:** the reveal fills the height left under any banner above it (a question for you, helping someone, practice) and nothing sits below it on the exchange page: before opening, the heading, the hint, the tap fallback and the gift; after, the name, the band and the button. The band follows the name however it wraps and sits between it and the button, so neither covers the other. It fits from 375 by 667 up, with or without banners; only smaller screens and the largest text size scroll, and enlarged text grows the screen rather than being cut off. The exchange's details wait on your person's page.
- **Tap fallback:** "Or tap here to open it" sits right under "Press and hold the gift", so it is on the first screen at every phone size and at the largest text size. The tap runs the same unravel on its own using the `unravel` token's tap duration: it gathers speed over the first fifth, runs evenly, and eases off over the last fifth. Space or Enter held down works as a hold.
- **In onboarding** nothing sits below the gift, so nothing else asks for attention first. An already opened name stays on pine, with the main button in the usual place. See [Join and return](../README.md#join-and-return) for the person-step states, retry and skip controls, and continuation.

**Materials in motion.** The light never moves: lips, shadows and shading are part of each thing and travel with it. A pressed panel or button dims as a whole, lip and shadow included. Knitting keeps its lift as it knits in, unravels or pops, so a stitch arrives already standing off the ground. Material lighting never pulses, shimmers or glows.

**The claim:** the card dyes pine from the button outward (clip-path circle, 440ms), and a knitted tag drops 70px on its strand and swings 20, -11, 7, -3, 5 degrees over 1000ms on cubic-bezier(0.25, 0.8, 0.3, 1). Undo lifts the tag 40px in 320ms and the dye recedes.

**The draw:** follow the [organizer's draw flow](../README.md#run-an-exchange).

**Opening a key:** the link preview grows into the app in 460ms, then "HI ROSA!" knits in.

**Reduced motion** (follows the phone's setting; preview it in the [design gallery](../README.md#run-locally)): every move between screens except the browser's own back and forward is a 160ms crossfade, the new screen over the old, and nothing slides, grows or dims; the gift opens at once on press or tap; stitched words appear without knitting; the claim tag fades in; toasts and sheets fade; each of the home-screen guide's scenes stays half as long again and changes as a fade, with nothing gliding, pressing or popping. Feedback that confirms an action stays.

### Haptics (where the phone allows)
| Moment | Haptic |
|---|---|
| A PIN digit, a size chip, a suggestion | tick |
| A refused or mismatched PIN | error |
| PIN made, Face ID on, all set, question sent, key sent | success |
| Each row of yarn pulled | tick |
| Your person revealed; names drawn and sealed | success |
| "I'm getting this" | firm tap |
| Sheet put away, back swipe finished, tab change | soft tap |

On the web this is `navigator.vibrate` where it exists; iPhone Safari has no web vibration, so the build should treat haptics as an enhancement and never as the only signal.

## Accessibility
- Every sentence 18px or more; every target 48px or more.
- Text sits on the red or pine wool, felted panels, tracks and the lit materials, and every pairing keeps 4.5:1 (3:1 for large text) at the lightest and darkest point under it, knit included ([`tests/unit/contrast.test.ts`](../tests/unit/contrast.test.ts)). The wool's knit stays barely there (5% white leaves, 7% on pine). Never on a knitted motif or band.
- Every hold has a visible tap path, and the hold works from the keyboard.
- Every ceremony has a reduced-motion version.
- State is always in words as well as colour.
- At the largest text size, use the narrow layout (`max-[299px]` in components; global overrides in [`tokens.css`](../src/styles/tokens.css)). Stack tab icons over labels, with 14px labels and each tab as wide as its word so the cream lens always holds the whole word, and keep cards' colour meaning. Give words room to wrap between words and keep content within the screen:
  - The edge and card sides tighten, and headings use the compact sizes defined by the global overrides; every sentence keeps its typography role size.
  - A row's words take the row's whole width under its leading picture and trailing control ([`stackRow` and `stackWords`](../src/components/ui/card.tsx)). Heading counts move below their titles. Decorative icons can step aside in fact and field rows.
  - Item-card words always take a full-width row below the picture, leaving the claim tag above them without reserved title padding. Loading rows and photo actions also give their words a full-width row.
  - A button's icon stacks over its label, and its corners soften so two or three lines stay inside the shape. Ticks sit over their word. A field's action (Add) moves under the field, and its label stays visible above the input.
  - Paired fields stack; size grids use fewer columns; shoe sizes get a full-width row above their stepper controls. QR images and loading placeholders stay square within the available width.
  - A sheet's title drops under the close disc. Stitched greetings and pass names scale down with the column; the pass's chevron moves below its name and its privacy caption can wrap. A stitched name on the borrowed-phone hand-over ("Hand this phone to", "Hand this phone back to") is stitched a word at a time and wraps between words at every width; a name with letters the alphabet cannot draw yet is set in bold type at the title size, as on the reveal.
  - A toast stays within the visible viewport, with its icon and Undo above a scrollable message, so a long item name cannot push Undo off screen.
  - Item titles never hyphenate, at any size or in any engine. Only a word longer than the available full-width line, or an address or code, may break inside itself. [`tests/e2e/largest-text.spec.ts`](../tests/e2e/largest-text.spec.ts) covers screens and conditional states in both languages using the simulated enlarged-text viewport in [`tests/helpers/largest-text.ts`](../tests/helpers/largest-text.ts), with additional width checks for the organizer input and claimed items.
- Focus: a 3px yarn-white ring, 3px offset (ink on light cards and inside sheets).

## Do's and Don'ts

### Do
- **Do** use one gold card per screen, for the one thing to do now.
- **Do** keep pine for yours and only-you, and say it in words.
- **Do** put your person first: the pass on Home and at the top of Family.
- **Do** use Undo instead of a confirm whenever the action can be reversed.
- **Do** keep every sentence at 18px or more and every target at 48px or more.
- **Do** let Spanish wrap.
- **Do** light everything from above, and tint a shadow with the ground it falls on.
- **Do** rank with weight: 700 titles over 400 sentences.

### Don't
- **Don't** put a border, cuff or edge band on a card. Its depth is the felt: a lit top lip and a soft shadow, nothing drawn around it.
- **Don't** use pine or gold for selection, ticks, switches or avatars.
- **Don't** put a small caps label above a heading.
- **Don't** stitch instructions, buttons, labels or avatars.
- **Don't** set text on a knitted motif or band, or let the wool's knit grow louder than a faint texture.
- **Don't** add a hold without a tap path and a reduced-motion path.
- **Don't** use flat black, or let anything glow.
- **Don't** show who asked a question, or when, anywhere but the asker's own pine marks; say in words that nobody sees who asked.
- **Don't** expose pairings or clues to them in notices, the activity list, animations, or the organizer's screens. See the [disputed-reveal recovery policy](../docs/architecture.md#disputed-reveal-recovery) for inference limits during recovery.

## Open decisions
- **Product pictures.** The gallery uses drawn stand-ins. Use fetched store photos in the app's item cards; whether to frame them differently is still open.
- **More stitched glyphs.** Choose which additional letters to draw for the family's names; see [The stitched alphabet](#the-stitched-alphabet) for the fallback.
