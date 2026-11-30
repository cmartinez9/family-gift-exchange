// @vitest-environment jsdom
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {dirname, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {compile} from "tailwindcss";
import {beforeAll, describe, expect, it} from "vitest";

/*
 * Every text pairing in the look keeps at least 4.5:1 (3:1 for large text), measured against the lightest and the
 * darkest point of each material it sits on: the wool ground where its light falls brightest and its knit shows,
 * each felt panel from its lit top face to its shade, the lit ink and cream, and the tab bar over whatever scrolls
 * under it. The colours are read from the compiled stylesheet, so a token change is checked here.
 */

const require = createRequire(import.meta.url);
const testDirectory = dirname(fileURLToPath(import.meta.url));
let root: CSSStyleDeclaration;

beforeAll(async () => {
  const path = resolve(testDirectory, "../../src/styles/tokens.css");
  // Tailwind only emits the theme colours something uses, so use every one this test reads
  const source = readFileSync(path, "utf8");
  const used = [...new Set(readFileSync(fileURLToPath(import.meta.url), "utf8").match(/--color-[a-z-]+/g))];
  const consumer = used.map((name, index) => `--contrast-${index}: var(${name});`).join(" ");
  const compiler = await compile(`${source} .contrast-consumer {${consumer}}`, {
    base: dirname(path),
    loadStylesheet: async (id, base) => {
      const file = id === "tailwindcss" ? require.resolve("tailwindcss/index.css") : resolve(base, id);
      return {path: file, base: dirname(file), content: readFileSync(file, "utf8")};
    },
  });
  const style = document.createElement("style");
  style.textContent = compiler.build([]);
  document.head.append(style);
  root = getComputedStyle(document.documentElement);
});

type RGBA = [number, number, number, number];

function token(name: string): string {
  const value = root.getPropertyValue(name).trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function parse(value: string): RGBA {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1) as RGBA;
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/i.exec(value);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
  throw new Error(`Cannot read the colour ${value}`);
}
const color = (name: string) => parse(token(name));

/** The knit's leaf colour, from the data URI of the wool's tile. */
function leaf(name: string): RGBA {
  const match = /rgba%28([\d.]+),([\d.]+),([\d.]+),([\d.]+)%29/.exec(token(name));
  if (!match) throw new Error(`${name} has no leaf colour`);
  return [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
}

/** A translucent colour laid over an opaque one. */
function over(top: RGBA, under: RGBA): RGBA {
  const a = top[3];
  return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1) as RGBA;
}

function luminance([r, g, b]: RGBA): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(text: RGBA, background: RGBA): number {
  const [a, b] = [luminance(over(text, background)), luminance(background)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** The points of a material text can sit on: its lit top and its shade, and with the knit showing through. */
function wool(ground: "red" | "pine"): RGBA[] {
  const top = color(`--wool-${ground}-top`);
  const lit = over(color(`--wool-${ground}-light`), top);
  const knit = leaf(`--wool-leaf-${ground}`);
  const mid = color(ground === "red" ? "--color-sweater-red" : "--color-pine");
  const low = color(`--wool-${ground}-low`);
  return [lit, over(knit, lit), top, mid, over(knit, mid), low, over(knit, low)];
}
const felt = (name: string) => [color(`--card-${name}`), color(`--card-${name}-low`)];

type Pairing = {name: string; text: string[]; on: () => RGBA[]; large?: boolean};

const pairings: Pairing[] = [
  {name: "words on the red wool", text: ["--color-snow-white", "--color-yarn-white"], on: () => wool("red")},
  {name: "words on the pine wool", text: ["--color-snow-white", "--color-yarn-white"], on: () => wool("pine")},
  {name: "the yarn-white panel", text: ["--color-ink", "--color-muted-ink", "--color-pine"], on: () => felt("info")},
  {name: "a track in the yarn-white panel", text: ["--color-ink", "--color-muted-ink"], on: () => [color("--card-track")]},
  {name: "the gold panel", text: ["--color-ink", "--color-gold-ink"], on: () => felt("next")},
  {name: "a track in the gold panel", text: ["--color-ink", "--color-gold-ink"], on: () => [color("--card-track-next")]},
  {name: "the pine panel, its knit showing", text: ["--color-snow-white", "--color-pale-pine"],
    on: () => felt("mine").flatMap((face) => [face, over(leaf("--wool-leaf-pine"), face)])},
  {name: "a track in the pine panel", text: ["--color-snow-white", "--color-pale-pine"], on: () => [color("--card-track-mine")]},
  {name: "the rose panel", text: ["--color-ink", "--color-muted-ink"], on: () => felt("taken")},
  {name: "a track in the rose panel", text: ["--color-ink"], on: () => [color("--card-track-taken")]},
  {name: "a sheet", text: ["--color-ink", "--color-muted-ink"], on: () => [color("--color-yarn-white")]},
  {name: "the lit ink (actions, picked chips, toasts, the mode banner)", text: ["--color-snow-white", "--color-gold"],
    on: () => [color("--ink-top"), color("--ink-low")]},
  {name: "the raised cream (the big action, the tab lens, avatars)", text: ["--color-oxblood", "--color-ink", "--color-pine"],
    on: () => [color("--cream-top"), color("--cream-low")]},
  {name: "the tab bar over the wool or a panel scrolling under it", text: ["--color-yarn-white"],
    on: () => [...wool("red"), ...wool("pine"), ...felt("info"), ...felt("next")].map((under) => over(color("--bar"), under))},
  {name: "a danger action", text: ["--color-snow-white"], on: () => [color("--color-danger")]},
];

describe("text contrast on every material", () => {
  it.each(pairings)("$name", ({text, on, large}) => {
    const minimum = large ? 3 : 4.5;
    for (const foreground of text) {
      for (const background of on()) {
        const ratio = contrast(color(foreground), background);
        expect(ratio, `${foreground} on rgb(${background.slice(0, 3).map(Math.round).join(", ")})`).toBeGreaterThanOrEqual(minimum);
      }
    }
  });

  it("keeps the wool's knit barely there under words", () => {
    expect(leaf("--wool-leaf-red")[3]).toBeLessThanOrEqual(0.06);
    expect(leaf("--wool-leaf-pine")[3]).toBeLessThanOrEqual(0.08);
  });
});
