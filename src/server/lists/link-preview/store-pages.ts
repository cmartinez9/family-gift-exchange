import type {DefaultTreeAdapterTypes} from "parse5";
import {urlHostname} from "./url";
import {asText, deepText, displayPrice, first, record} from "./values";

/** The parts of a page that store-specific readers use, gathered while the page is parsed once. */
export type PageParts = {
  ids: Map<string, DefaultTreeAdapterTypes.Element>;
  nextData?: string;
};

type StoreFields = {title?: string; image?: string; price?: string; brand?: string};

const on = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);
const attribute = (element: DefaultTreeAdapterTypes.Element | undefined, name: string) =>
  asText(element?.attrs.find((attr) => attr.name === name)?.value);
const words = (value: string | undefined) => asText(value?.replace(/\s+/g, " "));
const webImage = (value: string | undefined) => value && /^(?:https?:)?\/\//i.test(value) ? value : undefined;

/** The biggest picture in Amazon's `data-a-dynamic-image` map of address to [width, height]. */
function largestImage(value: string | undefined) {
  try {
    const sizes = Object.entries(record(JSON.parse(value ?? "")));
    let best: [string, number] | undefined;
    for (const [url, size] of sizes) {
      const area = Array.isArray(size) ? Number(size[0]) * Number(size[1]) : 0;
      if (!best || area > best[1]) best = [url, area];
    }
    return best?.[0];
  } catch {
    return undefined;
  }
}

const classes = (element: DefaultTreeAdapterTypes.Element) => attribute(element, "class")?.split(/\s+/) ?? [];

/** The first element at or under `node`, in page order, that `test` accepts. */
function find(
  node: DefaultTreeAdapterTypes.Node, test: (element: DefaultTreeAdapterTypes.Element) => boolean,
): DefaultTreeAdapterTypes.Element | undefined {
  if ("tagName" in node && test(node)) return node;
  if (!("childNodes" in node)) return;
  for (const child of node.childNodes) {
    const found = find(child, test);
    if (found) return found;
  }
}

/** The ids of Amazon's buy-box price blocks, the main one first. A product nobody sells new leaves them empty. */
export const amazonPriceIds = ["corePrice_feature_div", "corePriceDisplay_desktop_feature_div", "corePrice_desktop"];

/**
 * The price Amazon asks in its buy box: its "price to pay", never the struck-out list price beside it. The
 * screen-reader copy can be blank, and then the visible digits carry it.
 */
function amazonPrice({ids}: PageParts) {
  for (const id of amazonPriceIds) {
    const block = ids.get(id);
    const price = block && find(block, (element) =>
      classes(element).some((name) => name === "priceToPay" || name === "apex-pricetopay-value"));
    if (!price) continue;
    const spoken = find(price, (element) => classes(element).includes("a-offscreen"));
    const shown = find(price, (element) => attribute(element, "aria-hidden") === "true");
    const text = words(spoken && deepText(spoken)) ?? words(shown && deepText(shown))?.replace(/\s+/g, "");
    if (text) return text;
  }
}

/**
 * Amazon's name, picture, price and brand can live in page markup without Open Graph or JSON-LD.
 */
function amazonPage({ids}: PageParts): StoreFields {
  const picture = ids.get("landingImage") ?? ids.get("imgBlkFront") ?? ids.get("ebooksImgBlkFront");
  const byline = words(ids.has("bylineInfo") ? deepText(ids.get("bylineInfo")!) : undefined);
  const brand = /^Visit the (.+?) Store$/i.exec(byline ?? "")?.[1] ?? /^Brand:\s*(.+)$/i.exec(byline ?? "")?.[1];
  return {
    title: words(ids.has("productTitle") ? deepText(ids.get("productTitle")!) : undefined),
    image: webImage(attribute(picture, "data-old-hires")) ?? webImage(largestImage(attribute(picture, "data-a-dynamic-image"))) ??
      webImage(attribute(picture, "src")),
    price: displayPrice(amazonPrice({ids}), "USD"),
    brand: asText(brand),
  };
}

/** Walmart's page state (`__NEXT_DATA__`) holds the product's name, brand, picture and price. */
function walmartPage({nextData}: PageParts): StoreFields {
  if (!nextData) return {};
  let product;
  try {
    product = record(record(record(record(record(JSON.parse(nextData)).props).pageProps).initialData).data).product;
  } catch {
    return {};
  }
  const item = record(product);
  const images = record(item.imageInfo);
  const price = record(record(item.priceInfo).currentPrice);
  return {
    title: asText(item.name),
    image: webImage(asText(images.thumbnailUrl) ?? asText(record(first(images.allImages)).url)),
    price: displayPrice(price.price, price.currencyUnit),
    brand: asText(item.brand),
  };
}

export function storePageMetadata(page: URL, parts: PageParts): StoreFields {
  const host = urlHostname(page);
  if (on(host, "amazon.com")) return amazonPage(parts);
  if (on(host, "walmart.com")) return walmartPage(parts);
  return {};
}

/**
 * A store's public product picture can remain available even when its page image cannot be copied. `more`
 * lists other addresses to try in order when the first gives no usable picture.
 */
export type StoreImage = {url: string; more?: string[]; minSide: number; type?: RegExp};

/**
 * UNIQLO's image server names a picture by color, and a product comes only in some colors: none is in every
 * product, and a link without `colorDisplayCode` does not say one. These are tried in order, the most common
 * first: black, white, navy, off white, dark gray, gray, natural, beige.
 */
const uniqloColors = ["09", "00", "69", "01", "08", "03", "30", "32"];

export function storeImageFor(store: {icon: string; productId?: string}, page: URL): StoreImage | undefined {
  const id = store.productId;
  if (!id) return;
  const color = page.searchParams.get("colorDisplayCode");
  if (store.icon === "uniqlo" && /^\d{6}$/.test(id) && (color === null || /^\d{2}$/.test(color)) &&
    /^\/us\//i.test(page.pathname)) {
    const [url, ...more] = [...new Set([color ?? uniqloColors[0], ...uniqloColors])]
      .map((code) => `https://image.uniqlo.com/UQ/ST3/us/imagesgoods/${id}/item/usgoods_${code}_${id}_3x4.jpg`);
    return {url, more, minSide: 40, type: /^image\/jpe?g\b/i};
  }
  // Amazon's image server answers a product's main picture by ASIN; an unknown ASIN gets a 1×1 GIF.
  if (store.icon === "amazon" && /^[A-Z\d]{10}$/.test(id)) {
    return {url: `https://m.media-amazon.com/images/P/${id}.01.L.jpg`, minSide: 40};
  }
  // Best Buy's image server names the main picture by SKU; an unknown SKU gets a PNG placeholder.
  if (store.icon === "best-buy" && /^\d{7}$/.test(id)) {
    return {
      url: `https://pisces.bbystatic.com/image2/BestBuy_US/images/products/${id.slice(0, 4)}/${id}_sd.jpg`,
      minSide: 40, type: /^image\/jpe?g\b/i,
    };
  }
}
