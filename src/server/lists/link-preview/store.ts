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

export function storeFor(url: URL) {
  const host = urlHostname(url);
  const slug = url.pathname.split("/").filter(Boolean);
  const on = (domain: string) => host === domain || host.endsWith(`.${domain}`);
  const page = url.pathname;
  if (on("amazon.com") || on("a.co") || on("amzn.to")) {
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
