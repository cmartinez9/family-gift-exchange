import "server-only";
import sharp from "sharp";
import {processListPhoto} from "../photo-storage";
import {TITLE_LIMIT} from "../validation";
import {checkLinkHost, fetchPreview, type PreviewNetwork} from "./http";
import {botWall, readProductMetadata} from "./metadata";
import {productName, storeFor} from "./store";
import {storeImageFor, type StoreImage} from "./store-pages";
import {cleanLink, cleanPageLink, parseLink, relatedLink, urlHostname} from "./url";

export {LinkError} from "./url";

/** The whole preview, pictures included. Saving never waits on it (see `fillLinkPreview`). */
const PREVIEW_MS = 8000;
/** The store's page alone, so a store that never answers still leaves time for its public picture. */
const PAGE_MS = 5000;

export type LinkPreview = {
  url: string;
  title: string | null;
  price: string | null;
  store: string;
  icon: string;
  productId?: string;
  brand?: string;
  image?: Buffer;
  favicon?: Buffer;
};

function previewText(value: string | undefined) {
  const cleaned = value?.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return cleaned ? [...cleaned].slice(0, TITLE_LIMIT).join("") : null;
}

const site = (url: URL) => urlHostname(url).split(".").slice(-2).join(".");

type ImageRules = Partial<Omit<StoreImage, "url" | "more">>;

/** Why a picture was not copied, for the log line: never the address or anything about the item. */
type ImageMiss = "no answer" | "refused" | "not an image" | "placeholder" | "unreadable";
type CopiedImage = {image: Buffer; miss?: undefined} | {image?: undefined; miss: ImageMiss};

async function copyImage(
  source: string | undefined, page: URL, signal: AbortSignal, network?: PreviewNetwork, rules: ImageRules = {},
): Promise<CopiedImage> {
  if (!source || signal.aborted) return {miss: "unreadable"};
  try {
    const image = relatedLink(source, page);
    const {response} = await fetchPreview(image, signal, "image", network);
    if (!response) return {miss: "no answer"};
    if (response.status !== 200) return {miss: "refused"};
    if (response.contentType?.startsWith("text/")) return {miss: "not an image"};
    if (rules.type && !rules.type.test(response.contentType ?? "")) return {miss: "placeholder"};
    if (rules.minSide) {
      const {width = 0, height = 0} = await sharp(response.body).metadata();
      if (Math.min(width, height) < rules.minSide) return {miss: "placeholder"};
    }
    return {image: await processListPhoto(response.body)};
  } catch {
    // A missing, unsafe or unreadable image leaves an otherwise valid card intact.
    return {miss: "unreadable"};
  }
}

export async function resolveLinkPreview(input: string, network?: PreviewNetwork): Promise<LinkPreview> {
  const {url, sharedTitle} = parseLink(input);
  const signal = AbortSignal.timeout(PREVIEW_MS);
  const pageSignal = AbortSignal.any([signal, AbortSignal.timeout(PAGE_MS)]);
  const page = await fetchPreview(url, pageSignal, "page", network);
  const response = page.response;
  const html = response?.body.toString("utf8") ?? "";
  const wall = response ? botWall(response.status, html) : undefined;
  const pageOutcome = wall ? "bot wall" : response && response.status !== 200 ? `HTTP ${response.status}` :
    pageSignal.aborted ? "timeout" : undefined;
  // A store that refuses by redirecting to its robot check (Walmart's /blocked) keeps the product's own link.
  const landed = wall && page.previous && site(page.previous) === site(page.url) ? page.previous : page.url;
  const pageUrl = cleanPageLink(landed);
  const store = storeFor(landed);
  const readable = response?.status === 200 && html.length >= 100 && !wall &&
    (!response.contentType || /(?:html|xhtml)/i.test(response.contentType));
  const metadata = readable ? readProductMetadata(html, pageUrl) : undefined;
  let image = (await copyImage(metadata?.image, pageUrl, signal, network, {minSide: 16})).image;
  let picture: string | undefined = image ? metadata?.imageSource : undefined;
  let fallback: ImageMiss | undefined;
  const storeImage = image ? undefined : storeImageFor(store, landed);
  for (const source of storeImage ? [storeImage.url, ...storeImage.more ?? []] : []) {
    if (signal.aborted) break;
    const copied = await copyImage(source, pageUrl, signal, network, storeImage);
    image = copied.image;
    fallback = signal.aborted ? undefined : copied.miss;
    if (image) {
      picture = "store-image";
      break;
    }
  }
  const favicon = !image && store.icon === "store"
    ? (await copyImage(metadata?.icon, pageUrl, signal, network)).image
    : undefined;
  console.info("Link preview", JSON.stringify({
    host: urlHostname(landed),
    outcome: pageOutcome ?? (metadata?.title || metadata?.price || metadata?.brand || image ? "filled" : "no metadata"),
    picture: picture ?? "none",
    // Why the store's public picture was not used, when one was tried: a refusal, or its placeholder for an unknown product.
    ...(!image && storeImage && {fallback: fallback ?? "timeout"}),
  }));
  return {
    url: cleanLink(landed),
    title: previewText(productName(metadata?.title, store.name)) ?? previewText(productName(sharedTitle, store.name)) ??
      previewText(store.title),
    price: metadata?.price ?? null,
    store: store.name,
    icon: store.icon,
    productId: store.productId,
    brand: previewText(metadata?.brand) ?? undefined,
    image,
    favicon,
  };
}

/**
 * What a link says before its page loads: the store, and a name from the link itself. The page fetch fills
 * in the rest later (see `fillLinkPreview` in ../items.ts), so saving never waits on a store's page.
 */
export async function linkPreviewFromUrl(input: string, network?: PreviewNetwork): Promise<LinkPreview> {
  const {url, sharedTitle} = parseLink(input);
  await checkLinkHost(url, AbortSignal.timeout(1500), network);
  const store = storeFor(url);
  return {
    url: cleanLink(url),
    title: previewText(productName(sharedTitle, store.name)) ?? previewText(store.title),
    price: null,
    store: store.name,
    icon: store.icon,
    productId: store.productId,
  };
}
