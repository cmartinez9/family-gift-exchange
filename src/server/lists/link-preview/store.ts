import {TITLE_LIMIT} from "../validation";
import {urlHostname} from "./url";

const minorWords = new Set(["a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "the", "to", "with"]);

/** A name from a link's words. An all-lowercase slug is capitalized; a slug the store cased keeps its case. */
function words(value = "") {
  try {
    value = decodeURIComponent(value);
  } catch {
    return "";
  }
  const text = value.replace(/[-_+]+/g, " ").replace(/\s+/g, " ").trim();
  if (/\p{Lu}/u.test(text)) return text;
  return text.split(" ").map((word, index) => index > 0 && minorWords.has(word) ? word
    : word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}

/** Amazon's own shops, by country, and its short-link hosts. */
const amazonHost = /(?:^|\.)(?:amazon\.(?:com|ca|com\.mx|com\.br|co\.uk|ie|de|fr|it|es|nl|se|pl|com\.be|com\.tr|ae|sa|eg|in|sg|com\.au|co\.jp)|a\.co|amzn\.(?:to|eu|asia))$/;

/** Amazon titles a page, and its app shares a product, as "Amazon.com: <name> : <department>". */
const amazonTitle = /^amazon(?:\.[a-z]{2,3}){1,2}\s*:/i;
/** What a Share button says around a link when it names no product. */
const noName = /^(?:(?:check (?:this|it) out|check out this (?:deal|product|item|find|listing)|look (?:at )?what i found|i found this)(?: (?:on|at|from) [\w .&'’-]+)?|shared? (?:from|via) [^!.:]+)$/i;

/**
 * A product's name from a page title or shared words, or none when the words only name the store (Amazon's
 * own "Amazon.com") or only invite a look. Amazon's "Amazon.com: … : Electronics" keeps just the product.
 */
export function productName(value: string | null | undefined, store: string) {
  let text = value?.slice(0, TITLE_LIMIT * 4).trim();
  if (!text) return undefined;
  const amazon = amazonTitle.exec(text);
  if (amazon) {
    text = text.slice(amazon[0].length).trim();
    const department = text.lastIndexOf(":");
    if (department > 0 && /\s/.test(text[department - 1]) && /\s/.test(text[department + 1] ?? "")) {
      text = text.slice(0, department).trim();
    }
  }
  if (!text) return undefined;
  let end = text.length;
  while (end > 0 && /[\s!.:]/.test(text[end - 1])) end--;
  const plain = text.toLowerCase().replace(/^www\./, "");
  if (noName.test(text.slice(0, end)) || plain === store.toLowerCase() || /^amazon(?:\.[a-z]{2,3}){0,2}$/.test(plain)) return undefined;
  return text;
}

export function storeFor(url: URL) {
  const host = urlHostname(url);
  const slug = url.pathname.split("/").filter(Boolean);
  const on = (domain: string) => host === domain || host.endsWith(`.${domain}`);
  const page = url.pathname;
  if (amazonHost.test(host)) {
    const product = /(?:\/([a-z\d][^/]*)\/)?(?:dp|gp\/product|gp\/aw\/d)\/([a-z\d]{10})(?:\/|$)/i.exec(page);
    const title = product?.[1] === "aw" || product?.[1] === "gp" ? "" : words(product?.[1]);
    return {name: "Amazon", icon: "amazon", title, productId: product?.[2].toUpperCase()};
  }
  if (on("etsy.com")) {
    const product = /\/listing\/(\d+)(?:\/([^/]+))?/.exec(page);
    return {name: "Etsy", icon: "etsy", title: words(product?.[2]), productId: product?.[1]};
  }
  if (on("walmart.com")) {
    const product = /\/ip\/(?:(?!\d+(?:\/|$))([^/]+)\/)?(\d+)(?:\/|$)/.exec(page);
    return {name: "Walmart", icon: "walmart", title: words(product?.[1]), productId: product?.[2]};
  }
  if (on("target.com")) {
    const product = /\/p\/(?:([^/]+)\/-\/)?A-(\d+)/i.exec(page);
    return {name: "Target", icon: "target", title: words(product?.[1]), productId: product?.[2]};
  }
  if (on("costco.com")) {
    const product = /\/([^/]+)\.product\.(\d+)\.html/i.exec(page);
    return {name: "Costco", icon: "costco", title: words(product?.[1]), productId: product?.[2]};
  }
  if (on("bestbuy.com")) {
    // Older links are /site/<name>/<sku>.p; newer ones are /product/<name>/<product code>/sku/<sku>.
    const product = /\/site\/(?:([^/]+)\/)?(\d+)\.p(?:\/|$)/i.exec(page) ??
      /\/product\/([^/]+)\/[a-z\d]+(?:\/sku\/(\d+))?(?:\/|$)/i.exec(page);
    const currentSlug = slug.at(-1)?.replace(/\.(?:html?|p)$/i, "") ?? "";
    return {
      name: "Best Buy",
      icon: "best-buy",
      title: words(product?.[1] ?? (slug.includes("product") && !/^\d+$/.test(currentSlug) ? currentSlug : "")),
      productId: product?.[2] ?? url.searchParams.get("skuId") ?? undefined,
    };
  }
  if (on("lego.com")) {
    const product = /\/product\/([^/]+?)-(\d+)(?:\/|$)/i.exec(page);
    return {name: "LEGO", icon: "lego", title: words(product?.[1]), productId: product?.[2]};
  }
  if (on("uniqlo.com")) {
    // A product code such as E422992-000 holds the six-digit product number; the link has no name in it.
    const product = /\/products\/[a-z]?(\d{6})-\d{3}(?:\/|$)/i.exec(page);
    return {name: "UNIQLO", icon: "uniqlo", title: "", productId: product?.[1]};
  }
  const lastWord = slug.findLast((part) => /[a-z]/i.test(part) && part !== "index")
    ?.replace(/\.(?:html?|aspx?|php)$/i, "");
  // A store's product number at the end of a longer name (Abercrombie's …-graphic-tee-60575380) is not part of it.
  const named = lastWord?.replace(/^(.*[a-z].*[-_+].*?)[-_+]\d{5,}$/i, "$1");
  return {
    name: host.replace(/^www\./, ""),
    icon: "store",
    title: words(named),
    productId: undefined,
  };
}
