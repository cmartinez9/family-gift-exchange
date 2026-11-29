import {parse, type DefaultTreeAdapterTypes} from "parse5";
import {storePageMetadata, type PageParts} from "./store-pages";
import {asText, displayPrice, first, record, type RecordValue} from "./values";

export type ProductMetadata = {
  title?: string;
  image?: string;
  price?: string;
  brand?: string;
  icon?: string;
  /** Where the picture came from, for the preview's log line. */
  imageSource?: "json-ld" | "store-page" | "microdata" | "open-graph" | "twitter";
};

const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
const productTypes = /(?:^|[/#])(?:Product|ProductGroup)$/;
const singleProduct = /(?:^|[/#])Product$/;
const productGroup = /(?:^|[/#])ProductGroup$/;

function productIn(value: unknown, types: RegExp, depth = 0): RecordValue | undefined {
  if (!value || typeof value !== "object" || depth > 8) return;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const product = productIn(entry, types, depth + 1);
      if (product) return product;
    }
    return;
  }
  const node = record(value);
  const nodeTypes = Array.isArray(node["@type"]) ? node["@type"] : [node["@type"]];
  if (nodeTypes.some((type) => typeof type === "string" && types.test(type))) return node;
  return productIn(node["@graph"], types, depth + 1) ?? productIn(node.mainEntity, types, depth + 1);
}

function offerPrice(offers: unknown) {
  const offer = record(first(offers));
  const specification = record(first(offer.priceSpecification));
  return displayPrice(offer.price ?? offer.lowPrice ?? specification.price,
    offer.priceCurrency ?? specification.priceCurrency);
}

function imageUrl(value: unknown) {
  const image = first(value);
  return asText(image) ?? asText(record(image).url) ?? asText(record(image).contentUrl);
}

function textIn(element: DefaultTreeAdapterTypes.Element) {
  return element.childNodes.map((node) => "value" in node ? node.value : "").join("").trim();
}

export type BotWall =
  "refused" | "amazon" | "perimeterx" | "datadome" | "kasada" | "cloudflare" | "akamai" | "fastly" | "istl";

const walls: [BotWall, RegExp][] = [
  ["amazon", /automated access to amazon data|validatecaptcha|enter the characters you see below|<title[^>]*>\s*robot check/i],
  // PerimeterX (HUMAN): Walmart's "Robot or human?" page, Wayfair's "Access to this page has been denied".
  ["perimeterx", /<title[^>]*>\s*(?:robot or human\??|access to this page has been denied)|id=["']px-captcha/i],
  // DataDome's refusal loads from captcha-delivery.com; its ordinary tag (tags.js) also sits on real pages.
  ["datadome", /captcha-delivery\.com|datadome captcha/i],
  ["kasada", /kasada challenge/i],
  ["cloudflare", /<title[^>]*>\s*(?:just a moment|attention required)|\/cdn-cgi\/challenge-platform/i],
  ["akamai", /<title[^>]*>\s*access denied|errors\.edgesuite\.net/i],
  // Fastly's challenge page (Abercrombie's). Its script path, /_fs-ch-…/, alone is checked below.
  ["fastly", /<title[^>]*>\s*client challenge\s*</i],
];

/** Names the robot check or refusal a store answered with, if it did. */
export function botWall(status: number, html: string): BotWall | undefined {
  for (const [name, pattern] of walls) if (pattern.test(html)) return name;
  // Kasada's script also runs on real pages, but alone it is the whole of a refusal page.
  if (html.length < 20_000 && /window\.KPSDK\s*=/.test(html)) return "kasada";
  // Fastly can embed its challenge script in a real page, but a short page around it is a challenge.
  if (html.length < 20_000 && /["'(]\/_fs-ch-[\w-]+\//.test(html)) return "fastly";
  // Nordstrom's interstitial: an untitled page of script that marks itself `istlWasHere`.
  if (/window\[["']istlWasHere["']\]\s*=\s*true/.test(html) && !/<title[^>]*>\s*[^<\s]/i.test(html)) return "istl";
  if (status === 403 || status === 429) return "refused";
}

const storeIds = new Set(["productTitle", "landingImage", "imgBlkFront", "ebooksImgBlkFront", "bylineInfo"]);

export function readProductMetadata(html: string, page?: URL): ProductMetadata {
  const document = parse(html);
  const meta = new Map<string, string>();
  const microProduct = new Map<string, string>();
  const parts: PageParts = {ids: new Map()};
  // The page's own Product (the chosen size or format) wins over a ProductGroup listing every variant.
  let product: RecordValue | undefined;
  let group: RecordValue | undefined;
  let title: string | undefined;
  let icon: string | undefined;

  const pending: {node: DefaultTreeAdapterTypes.Node; insideProduct: boolean}[] = [
    {node: document, insideProduct: false},
  ];
  while (pending.length) {
    const {node, insideProduct: inheritedProduct} = pending.pop()!;
    let insideProduct = inheritedProduct;
    if ("tagName" in node) {
      const attrs = Object.fromEntries(node.attrs.map(({name, value}) => [name, value]));
      if ("itemscope" in attrs && attrs.itemtype) {
        insideProduct = productTypes.test(attrs.itemtype) ||
          (insideProduct && /(?:^|[/#])(?:Offer|AggregateOffer|Brand|ImageObject)$/.test(attrs.itemtype));
      }
      if (node.tagName === "meta") {
        const key = (attrs.property ?? attrs.name)?.toLowerCase();
        if (key && attrs.content && !meta.has(key)) meta.set(key, attrs.content.trim());
      }
      if (insideProduct && attrs.itemprop) {
        const value = (attrs.content ?? attrs.src ?? attrs.href ?? textIn(node)).trim();
        if (value && !microProduct.has(attrs.itemprop)) microProduct.set(attrs.itemprop, value);
      }
      if (node.tagName === "script") {
        const type = attrs.type?.toLowerCase().trim();
        if (!product && type === "application/ld+json") {
          try {
            const data = JSON.parse(textIn(node));
            product = productIn(data, singleProduct);
            group ??= productIn(data, productGroup);
          } catch {
            // Invalid structured data leaves the remaining metadata sources available.
          }
        }
        if (attrs.id === "__NEXT_DATA__" && parts.nextData === undefined) parts.nextData = textIn(node);
      }
      if (attrs.id && storeIds.has(attrs.id) && !parts.ids.has(attrs.id)) parts.ids.set(attrs.id, node);
      if (node.tagName === "title" && node.namespaceURI === HTML_NAMESPACE && !title) title = asText(textIn(node));
      if (node.tagName === "link" && !icon && /(?:^|\s)(?:icon|apple-touch-icon)(?:\s|$)/i.test(attrs.rel ?? "")) {
        icon = asText(attrs.href);
      }
    }
    if ("childNodes" in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) {
        pending.push({node: node.childNodes[i], insideProduct});
      }
    }
  }

  // A ProductGroup (one listing, several sizes or colors) keeps its offers and often its picture on its
  // variants. The first variant may not be the one the link chose, so its price comes after the page's own.
  product ??= group;
  const variant = record(first(product?.hasVariant));
  const productPrice = offerPrice(product?.offers) ??
    displayPrice(microProduct.get("price") ?? microProduct.get("lowPrice"), microProduct.get("priceCurrency"));
  const store = page ? storePageMetadata(page, parts) : {};
  const productBrand = product?.brand ?? variant.brand;

  const images: [ProductMetadata["imageSource"], string | undefined][] = [
    ["json-ld", imageUrl(product?.image) ?? imageUrl(variant.image)],
    ["store-page", store.image],
    ["microdata", microProduct.get("image")],
    ["open-graph", meta.get("og:image:secure_url") ?? meta.get("og:image")],
    ["twitter", meta.get("twitter:image") ?? meta.get("twitter:image:src")],
  ];
  const [imageSource, image] = images.find(([, url]) => url) ?? [];

  return {
    title: asText(product?.name) ?? store.title ?? microProduct.get("name") ?? meta.get("og:title") ??
      meta.get("twitter:title") ?? title,
    image,
    imageSource,
    price: productPrice ?? store.price ??
      displayPrice(meta.get("product:price:amount") ?? meta.get("og:price:amount"),
        meta.get("product:price:currency") ?? meta.get("og:price:currency")) ?? offerPrice(variant.offers),
    brand: asText(record(first(productBrand)).name) ?? asText(productBrand) ?? store.brand ??
      microProduct.get("brand") ?? meta.get("product:brand"),
    icon,
  };
}
