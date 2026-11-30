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
