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

/**
 * Amazon's name, picture and brand can live in page markup without Open Graph or JSON-LD.
 */
function amazonPage({ids}: PageParts): StoreFields {
  const picture = ids.get("landingImage") ?? ids.get("imgBlkFront") ?? ids.get("ebooksImgBlkFront");
  const byline = words(ids.has("bylineInfo") ? deepText(ids.get("bylineInfo")!) : undefined);
  const brand = /^Visit the (.+?) Store$/i.exec(byline ?? "")?.[1] ?? /^Brand:\s*(.+)$/i.exec(byline ?? "")?.[1];
  return {
    title: words(ids.has("productTitle") ? deepText(ids.get("productTitle")!) : undefined),
    image: webImage(attribute(picture, "data-old-hires")) ?? webImage(largestImage(attribute(picture, "data-a-dynamic-image"))) ??
      webImage(attribute(picture, "src")),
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

/** A store's public product picture can remain available even when its page image cannot be copied. */
export type StoreImage = {url: string; minSide: number; type?: RegExp};

export function storeImageFor(store: {icon: string; productId?: string}, page: URL): StoreImage | undefined {
  const id = store.productId;
  if (!id) return;
  // UNIQLO US names each color's picture by product number and the link's two-digit color code; an
  // unknown product or color gets a 404 page, never a placeholder picture.
  const color = page.searchParams.get("colorDisplayCode");
  if (store.icon === "uniqlo" && /^\d{6}$/.test(id) && /^\d{2}$/.test(color ?? "") && /^\/us\//i.test(page.pathname)) {
    return {
      url: `https://image.uniqlo.com/UQ/ST3/us/imagesgoods/${id}/item/usgoods_${color}_${id}_3x4.jpg`,
      minSide: 40, type: /^image\/jpe?g\b/i,
    };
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
