import {readFile} from "node:fs/promises";
import {PassThrough} from "node:stream";
import {brotliCompressSync, gzipSync} from "node:zlib";
import fc from "fast-check";
import sharp from "sharp";
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {linkPreviewFromUrl, resolveLinkPreview} from "../../src/server/lists/link-preview";
import {
  fetchPreview, MAX_PAGE_BYTES, MAX_PREVIEW_BYTES, readBody, type PreviewNetwork, type PreviewResponse,
} from "../../src/server/lists/link-preview/http";
import {botWall, readProductMetadata} from "../../src/server/lists/link-preview/metadata";
import {productName} from "../../src/server/lists/link-preview/store";
import {cleanLink, cleanPageLink, parseLink, safeStoredLink} from "../../src/server/lists/link-preview/url";

vi.mock("server-only", () => ({}));

beforeEach(() => {
  // Each preview logs one diagnostic line; keep test output quiet.
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

const fixture = (name: string) => readFile(new URL(`./fixtures/link-preview/${name}.html`, import.meta.url), "utf8");
const publicAddress = {address: "93.184.216.34", family: 4};

function fakeNetwork(handler: (url: URL) => Partial<PreviewResponse> = () => ({status: 403})) {
  return {
    lookup: vi.fn<PreviewNetwork["lookup"]>().mockResolvedValue([publicAddress]),
    request: vi.fn<PreviewNetwork["request"]>(async (url) => ({
      status: 200, contentType: "text/html", body: Buffer.alloc(0), ...handler(url),
    })),
  } satisfies PreviewNetwork;
}

describe("preview address checks", () => {
  it.each([
    "javascript:alert(1)", "data:text/plain,hello", "file:///tmp/file", "ftp://shop.example.com/gift",
    "http://localhost/a", "http://printer.local/a", "https://member:secret@shop.example.com/gift",
    "http://127.0.0.1", "http://10.0.0.1", "http://169.254.169.254", "http://168.63.129.16/",
    "http://100.100.100.200", "http://[::1]/", "http://[fd00::1]/", "http://[::ffff:192.0.2.1]/",
  ])("refuses unsafe input %s before making a request", async (input) => {
    const network = fakeNetwork();
    await expect(resolveLinkPreview(input, network)).rejects.toMatchObject({code: "unsafe-link"});
    expect(network.lookup).not.toHaveBeenCalled();
    expect(network.request).not.toHaveBeenCalled();
  });

  it("refuses markup and a URL above the input cap", async () => {
    const network = fakeNetwork();
    for (const input of ["<b>shop.example.com</b>", `https://example.com/${"x".repeat(2048)}`]) {
      await expect(resolveLinkPreview(input, network)).rejects.toMatchObject({code: "invalid-link"});
    }
    expect(network.request).not.toHaveBeenCalled();
  });

  it("checks every DNS result and passes the checked connection address to the transport", async () => {
    const network = fakeNetwork();
    network.lookup
      .mockResolvedValueOnce([publicAddress, {address: "192.168.0.2", family: 4}])
      .mockResolvedValueOnce([publicAddress]);
    await expect(resolveLinkPreview("shop.example.com", network)).rejects.toMatchObject({code: "unsafe-link"});
    expect(network.request).not.toHaveBeenCalled();
    await resolveLinkPreview("shop.example.com", network);
    expect(network.request.mock.calls[0][1]).toEqual(publicAddress);
  });

  it("refuses a redirect whose hostname resolves locally", async () => {
    const network = fakeNetwork(() => ({status: 302, location: "https://blocked.example.com/gift"}));
    network.lookup.mockResolvedValueOnce([publicAddress]).mockResolvedValueOnce([{address: "127.0.0.1", family: 4}]);
    await expect(resolveLinkPreview("https://short.example.com/gift", network)).rejects.toMatchObject({code: "unsafe-link"});
    expect(network.request).toHaveBeenCalledTimes(1);
  });

  it("checks each hop, stops after five hops and keeps the last checked URL", async () => {
    const network = fakeNetwork((url) => ({
      status: 302, location: `https://s${Number(url.hostname[1]) + 1}.example.com/gift`,
    }));
    const preview = await resolveLinkPreview("https://s0.example.com/gift", network);
    expect(network.lookup).toHaveBeenCalledTimes(6);
    expect(network.request).toHaveBeenCalledTimes(6);
    expect(preview.url).toBe("https://s5.example.com/gift");
    expect(preview.image).toBeUndefined();
  });

  it("strips tracking keys without changing an unrelated parameter", () => {
    fc.assert(fc.property(fc.string(), (value) => {
      const input = new URL("https://shop.example.com/gift");
      input.searchParams.append("item", value);
      input.searchParams.append("UTM_campaign", "winter");
      input.searchParams.append("fbclid", "tracking");
      const cleaned = new URL(cleanLink(input));
      expect([...cleaned.searchParams]).toEqual([["item", input.searchParams.get("item")]]);
      expect(cleanLink(cleaned)).toBe(cleaned.href);
    }));
  });
});

describe("preview content and fallback", () => {
  it.each([
    ["amazon.com/Wool-Scarf/dp/B123456789?tag=affiliate", "Amazon", "Wool Scarf", "B123456789"],
    ["www.etsy.com/listing/12345/woven-basket", "Etsy", "Woven Basket", "12345"],
    ["www.walmart.com/ip/Fuzzy-Blanket/12345", "Walmart", "Fuzzy Blanket", "12345"],
    ["www.target.com/p/Winter-Mug/-/A-12345", "Target", "Winter Mug", "12345"],
    ["www.costco.com/winter-boots.product.12345.html", "Costco", "Winter Boots", "12345"],
    ["www.bestbuy.com/site/music-player/12345.p", "Best Buy", "Music Player", "12345"],
    ["www.bestbuy.com/product/music-player-and-dock/J39H378SKW/sku/1234567", "Best Buy", "Music Player and Dock", "1234567"],
    ["www.lego.com/en-us/product/winter-workshop-12345", "LEGO", "Winter Workshop", "12345"],
  ])("creates a store card for %s when the page is blocked", async (input, store, title, productId) => {
    const preview = await resolveLinkPreview(input, fakeNetwork());
    expect(preview).toMatchObject({store, title, productId, url: `https://${input.split("?")[0]}`});
    expect(preview.icon).not.toBe("store");
    expect(preview.image).toBeUndefined();
    expect(preview.price).toBeNull();
  });

  it("uses the shared title after expanding a store short link when blocked", async () => {
    const network = fakeNetwork((url) => url.hostname === "a.co"
      ? {status: 301, location: "https://www.amazon.com/dp/B123456789?ref=share"}
      : {status: 200, body: Buffer.from("<!doctype html><title>Robot Check</title><p>Automated access to Amazon data.</p>".repeat(2))});
    const result = await resolveLinkPreview("A gift from the store\nhttps://a.co/sample", network);
    expect(result).toMatchObject({
      url: "https://www.amazon.com/dp/B123456789", title: "A gift from the store", store: "Amazon",
    });
    expect(result.image).toBeUndefined();
  });

  it("reads product, Open Graph, Twitter, and page title metadata in order", async () => {
    await expect(fixture("product").then(readProductMetadata)).resolves.toMatchObject({
      title: "Frost & Flannel Scarf", image: "/scarf.png", brand: "Snowday", price: "28.50",
    });
    await expect(fixture("open-graph").then(readProductMetadata)).resolves.toMatchObject({
      title: "Cozy & Warm Throw", image: "/throw.png", price: "19.95",
    });
    await expect(fixture("twitter").then(readProductMetadata)).resolves.toMatchObject({
      title: "Tiny House Mug", image: "/mug.png",
    });
    await expect(fixture("title-icon").then(readProductMetadata)).resolves.toMatchObject({
      title: "Woven Basket & Lid", icon: "/store-icon.png",
    });
  });

  it("follows relative images safely and gives callers re-encoded bytes", async () => {
    const html = Buffer.from(await fixture("product"));
    const png = await sharp({create: {width: 16, height: 16, channels: 3, background: "#c0e8d9"}})
      .png().toBuffer();
    const network = fakeNetwork((url) => url.pathname === "/scarf.png"
      ? {body: png, contentType: "image/png"}
      : {body: html});
    const result = await resolveLinkPreview("https://shop.example.com/gift", network);
    expect(result).toMatchObject({title: "Frost & Flannel Scarf", price: "28.50"});
    expect((await sharp(result.image).metadata()).format).toBe("webp");
    expect(network.request.mock.calls.map(([url]) => url.pathname)).toEqual(["/gift", "/scarf.png"]);
  });

  it("keeps a valid card when an image points to a refused address or is oversized", async () => {
    const html = (await fixture("product")).replace("/scarf.png", "http://127.0.0.1/image");
    const network = fakeNetwork(() => ({body: Buffer.from(html)}));
    const result = await resolveLinkPreview("https://shop.example.com/gift", network);
    expect(result.title).toBe("Frost & Flannel Scarf");
    expect(result.image).toBeUndefined();
    expect(network.request).toHaveBeenCalledTimes(1);
    const oversized = fakeNetwork((url) => url.pathname === "/scarf.png"
      ? {body: Buffer.alloc(MAX_PREVIEW_BYTES + 1), contentType: "image/png"}
      : {body: Buffer.from(html.replace("http://127.0.0.1/image", "/scarf.png"))});
    await expect(resolveLinkPreview("https://shop.example.com/gift", oversized)).resolves.toMatchObject({
      title: "Frost & Flannel Scarf", image: undefined,
    });
  });

  it("reads the start of a page longer than the page limit instead of dropping it", async () => {
    const html = await fixture("product");
    const long = Buffer.concat([Buffer.from(html), Buffer.alloc(MAX_PAGE_BYTES, " ")]);
    const network = fakeNetwork(() => ({body: long}));
    await expect(resolveLinkPreview("https://shop.example.com/gift", network)).resolves.toMatchObject({
      title: "Frost & Flannel Scarf", price: "28.50",
    });
  });

  it("cleans a schemeless store address", () => {
    expect(parseLink("example.com:443/frosted-mug").url.href).toBe("https://example.com/frosted-mug");
  });
});

describe("product name filtering", () => {
  it.each([
    ["Amazon.com: Wool Scarf, Charcoal : Clothing, Shoes & Jewelry", "Wool Scarf, Charcoal"],
    ["Amazon.com.mx:\tBufanda de lana\t:\tRopa", "Bufanda de lana"],
    ["Amazon.com: Tea: Earl Grey", "Tea: Earl Grey"],
    ["Amazon.com: Tea : Earl Grey : Grocery", "Tea : Earl Grey"],
    ["Amazon.com: Wool Scarf", "Wool Scarf"],
    ["Check out this product on Amazon!!!", undefined],
    ["Check this out!", undefined],
    ["Look at what I found at Amazon...", undefined],
    ["Shared from the app!", undefined],
    ["Share via Amazon", undefined],
    ["Amazon.com", undefined],
    ["Wool Scarf!", "Wool Scarf!"],
  ])("keeps product names and discards sharing boilerplate: %j", (input, expected) => {
    expect(productName(input, "Amazon")).toBe(expected);
  });

  it.each([
    "shared from" + " on".repeat(1000) + " ".repeat(3000) + "!x",
    "amazon.com: a" + " ".repeat(40_000) + "b",
    "Wool Scarf ".repeat(300_000),
  ])("bounds work on oversized and backtracking-prone titles", (input) => {
    const start = performance.now();
    const title = productName(input, "Amazon");
    expect(performance.now() - start).toBeLessThan(1000);
    expect(title?.length ?? 0).toBeLessThanOrEqual(800);
  });
});

describe("saving a link before its page loads", () => {
  it("names the store and the item from the link alone, without requesting the page", async () => {
    const network = fakeNetwork();
    await expect(linkPreviewFromUrl("https://www.target.com/p/fleece-robe/-/A-12345?utm_source=x", network)).resolves.toEqual({
      url: "https://www.target.com/p/fleece-robe/-/A-12345", title: "Fleece Robe", price: null,
      store: "Target", icon: "target", productId: "12345",
    });
    await expect(linkPreviewFromUrl("Look at this mug https://shop.example.com/p/123", network))
      .resolves.toMatchObject({title: "Look at this mug", store: "shop.example.com", icon: "store"});
    expect(network.lookup).toHaveBeenCalledTimes(2);
    expect(network.request).not.toHaveBeenCalled();
  });

  it.each([
    ["Nordstrom Cashmere Crewneck Sweater https://www.nordstrom.com/s/8129141", "Nordstrom Cashmere Crewneck Sweater"],
    ["Crew Neck T-Shirt\n\nhttps://www.uniqlo.com/us/en/products/E422992-000/00?colorDisplayCode=09", "Crew Neck T-Shirt"],
    ["https://www.abercrombie.com/shop/us/p/63392327 100% Cotton Crew Sweater", "100% Cotton Crew Sweater"],
    ["Check out Fuzzy Blanket at Walmart:\nhttps://www.walmart.com/ip/12345\nShared from the app", "Check out Fuzzy Blanket at Walmart: Shared from the app"],
  ])("names the item from everything a store's Share button gives: %j", async (shared, title) => {
    const network = fakeNetwork();
    expect(parseLink(shared).sharedTitle.replace(/\s+/g, " ")).toBe(title);
    await expect(linkPreviewFromUrl(shared, network)).resolves.toMatchObject({title});
    // The same name stays when the store then refuses its page.
    await expect(resolveLinkPreview(shared, network)).resolves.toMatchObject({title, image: undefined});
  });

  it.each([
    ["Amazon.com: Wool Scarf, Charcoal : Clothing, Shoes & Jewelry https://a.co/d/0aBcDeF", "Wool Scarf, Charcoal"],
    ["Amazon.com.mx: Bufanda de lana : Ropa https://a.co/d/0aBcDeF", "Bufanda de lana"],
    ["Check out this product on Amazon https://a.co/d/0aBcDeF", null],
    ["Check this out! https://a.co/d/0aBcDeF", null],
    ["Amazon.com https://a.co/d/0aBcDeF", null],
    ["Amazon https://a.co/d/0aBcDeF", null],
  ])("keeps only a product's name from Amazon's shared words: %j", async (shared, title) => {
    const network = fakeNetwork((url) => url.hostname === "a.co"
      ? {status: 301, location: "https://www.amazon.com/dp/B0CHWRXH8B"}
      : {status: 403});
    await expect(linkPreviewFromUrl(shared, network)).resolves.toMatchObject({title, store: "Amazon"});
    await expect(resolveLinkPreview(shared, network)).resolves.toMatchObject({title, store: "Amazon"});
  });

  it("never names an item \"Amazon.com\" from the title of a page with no product name", async () => {
    const page = Buffer.from(`<!doctype html><html><head><title>Amazon.com</title></head><body>${"<p>Shop</p>".repeat(20)}</body></html>`);
    const preview = await resolveLinkPreview("https://www.amazon.com/dp/B0CHWRXH8B", fakeNetwork((url) =>
      url.hostname === "m.media-amazon.com" ? {status: 404} : {body: page}));
    expect(preview.title).toBeNull();
    const titled = Buffer.from(`<!doctype html><html><head><title>Amazon.com: Wool Scarf : Clothing</title></head><body>${"<p>Shop</p>".repeat(20)}</body></html>`);
    await expect(resolveLinkPreview("https://www.amazon.com/dp/B0CHWRXH8B", fakeNetwork(() => ({body: titled}))))
      .resolves.toMatchObject({title: "Wool Scarf"});
  });

  it("keeps the same address rules as the page fetch", async () => {
    const network = fakeNetwork();
    for (const input of ["http://localhost/a", "http://10.0.0.1", "javascript:alert(1)"]) {
      await expect(linkPreviewFromUrl(input, network)).rejects.toMatchObject({code: "unsafe-link"});
    }
    await expect(linkPreviewFromUrl("<b>shop.example.com</b>", network)).rejects.toMatchObject({code: "invalid-link"});
    network.lookup.mockResolvedValueOnce([{address: "192.168.0.2", family: 4}]);
    await expect(linkPreviewFromUrl("https://inside.example.com/gift", network)).rejects.toMatchObject({code: "unsafe-link"});
  });

  it("does not wait on a lookup that fails or hangs", async () => {
    const network = fakeNetwork();
    network.lookup.mockRejectedValueOnce(new Error("ENOTFOUND"));
    await expect(linkPreviewFromUrl("https://gone.example.com/gift", network)).resolves.toMatchObject({store: "gone.example.com"});
    vi.useFakeTimers();
    try {
      network.lookup.mockReturnValueOnce(new Promise(() => {}));
      const saved = linkPreviewFromUrl("https://slow.example.com/gift", network);
      await vi.advanceTimersByTimeAsync(1600);
      await expect(saved).resolves.toMatchObject({store: "slow.example.com"});
    } finally {
      vi.useRealTimers();
    }
  });
});

const wall = (name: string) => fixture(`walls/${name}`);
const picture = (width: number, height = width, format: "png" | "jpeg" = "png") =>
  sharp({create: {width, height, channels: 3, background: "#c0e8d9"}})[format]().toBuffer();

describe("store refusals", () => {
  it.each([
    ["amazon-robot-check", "amazon"],
    ["walmart-robot-or-human", "perimeterx"],
    ["wayfair-perimeterx", "perimeterx"],
    ["etsy-datadome", "datadome"],
    ["kohls-akamai", "akamai"],
    ["lego-cloudflare", "cloudflare"],
    ["costco-kasada", "kasada"],
    ["abercrombie-fastly", "fastly"],
    ["nordstrom-interstitial", "istl"],
  ])("recognizes the %s page even when it is served with status 200", async (name, kind) => {
    expect(botWall(200, await wall(name))).toBe(kind);
  });

  it.each(["amazon-product", "walmart-product", "nike-product-group", "product"])(
    "does not mistake the real %s page for a refusal", async (name) => {
      expect(botWall(200, await fixture(name))).toBeUndefined();
    },
  );

  it("treats a page that only loads a protection script as real, and any 403 or 429 as a refusal", async () => {
    const script = "<script>window.KPSDK={};</script><script src=\"https://js.datadome.co/tags.js\"></script>";
    const page = (await fixture("product")).replace("</head>", `${script}</head>`) + " ".repeat(20_000);
    expect(botWall(200, page)).toBeUndefined();
    expect(botWall(403, "")).toBe("refused");
    expect(botWall(429, "")).toBe("refused");
  });

  it("treats a real page that embeds Fastly's challenge script, or marks itself istl, as real", async () => {
    const script = "<script src=\"/_fs-ch-1T1wmsGaOgGaSxcX/challenge.js\"></script>" +
      "<script>window['istlWasHere'] = true;</script>";
    const page = (await fixture("product")).replace("</head>", `${script}</head>`);
    expect(botWall(200, page)).toBeUndefined();
    const png = await picture(32);
    const network = fakeNetwork((url) => url.pathname === "/scarf.png"
      ? {body: png, contentType: "image/png"}
      : {body: Buffer.from(page)});
    const preview = await resolveLinkPreview("https://shop.example.com/scarf", network);
    expect(preview).toMatchObject({title: "Frost & Flannel Scarf", price: "28.50", brand: "Snowday"});
    expect(preview.image).toBeDefined();
  });

  it.each([
    [
      "abercrombie-fastly",
      "https://www.abercrombie.com/shop/us/p/minnesota-vikings-vintage-inspired-graphic-tee-60575380" +
        "?categoryId=615535627&faceout=model&seq=03&gridProductPosition=18",
      "Minnesota Vikings Vintage Inspired Graphic Tee",
    ],
    [
      "nordstrom-interstitial",
      "https://www.nordstrom.com/s/fields-flip-flop-men/8205113?origin=category-personalizedsort" +
        "&breadcrumb=Home%2FMen%2FShoes%2FSandals+%26+Flip-Flops&color=4444455MG2",
      "Fields Flip Flop Men",
    ],
  ])("never names an item from the %s challenge, and names it from the link instead", async (name, link, title) => {
    const challenge = Buffer.from(await wall(name));
    const network = fakeNetwork(() => ({body: challenge}));
    await expect(linkPreviewFromUrl(link, network)).resolves.toMatchObject({title, url: link});
    const preview = await resolveLinkPreview(link, network);
    expect(preview).toMatchObject({title, url: link, price: null, icon: "store"});
    expect(preview.image).toBeUndefined();
    expect(preview.favicon).toBeUndefined();
    expect(network.request).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveBeenCalledExactlyOnceWith("Link preview", JSON.stringify({
      host: new URL(link).hostname, outcome: "bot wall", picture: "none",
    }));
  });

  it.each([404, 200])("names a Walmart item from its link when Walmart answers %s with its not-found page", async (status) => {
    const notFound = Buffer.from(await fixture("walmart-not-found"));
    const link = "https://www.walmart.com/ip/Great-Value-String-Low-Moisture-Part-Skim-Mozzarella-Cheese-12-oz-Bag-12-Sticks/" +
      "364923224?classType=REGULAR&athbdg=L1200";
    const network = fakeNetwork(() => ({status, body: notFound}));
    const preview = await resolveLinkPreview(link, network);
    expect(preview).toMatchObject({
      url: link, title: "Great Value String Low Moisture Part Skim Mozzarella Cheese 12 oz Bag 12 Sticks",
      store: "Walmart", productId: "364923224", price: null,
    });
    expect(preview.title).not.toMatch(/find|404|walmart/i);
    expect(preview.image).toBeUndefined();
    expect(network.request.mock.calls[0][0].href).toBe(link.split("?")[0]);
  });

  it("never fills an item from Walmart's robot check, and keeps the product link it redirected from", async () => {
    const robot = Buffer.from(await wall("walmart-robot-or-human"));
    const network = fakeNetwork((url) => {
      if (url.pathname === "/ip/5689919121") return {status: 301, location: "/ip/AirPods-Pro-USB-C/5689919121"};
      if (url.pathname.startsWith("/ip/")) return {status: 307, location: "/blocked?url=L2lwLzU2ODk5MTkxMjE=&uuid=x&g=b"};
      return {body: robot};
    });
    const preview = await resolveLinkPreview("https://www.walmart.com/ip/5689919121", network);
    expect(preview).toMatchObject({
      url: "https://www.walmart.com/ip/AirPods-Pro-USB-C/5689919121", title: "AirPods Pro USB C",
      store: "Walmart", productId: "5689919121", price: null,
    });
    expect(preview.image).toBeUndefined();
  });

  it("keeps the shared title and no picture when every request is refused", async () => {
    const network = fakeNetwork(() => ({status: 403}));
    const preview = await resolveLinkPreview("Cozy socks https://www.etsy.com/listing/12345/wool-socks", network);
    expect(preview).toMatchObject({title: "Cozy socks", store: "Etsy", productId: "12345"});
    expect(preview.image).toBeUndefined();
  });
});

describe("store pages", () => {
  it("reads Amazon's name, picture and brand from its own markup", async () => {
    const html = await fixture("amazon-product");
    expect(readProductMetadata(html, new URL("https://www.amazon.com/dp/B0CHWRXH8B"))).toMatchObject({
      title: "Apple AirPods Pro (2nd Generation) Wireless Ear Buds with USB-C Charging, Up to 2X More Active Noise " +
        "Cancelling Bluetooth Headphones, Transparency Mode, Adaptive, Personalized Spatial Audio, White",
      image: "https://m.media-amazon.com/images/I/51NRGHU2NoL._AC_SL1500_.jpg",
      brand: "Apple",
      price: undefined,
      imageSource: "store-page",
    });
    // The markup is only trusted on Amazon's own pages.
    expect(readProductMetadata(html, new URL("https://shop.example.com/dp/B0CHWRXH8B")).image).toBeUndefined();
  });

  it("reads Amazon's buy-box price, not the list price struck out beside it", async () => {
    const html = await fixture("amazon-price");
    const page = new URL("https://www.amazon.com/dp/B0FQFB8FMG");
    expect(readProductMetadata(html, page)).toMatchObject({title: "Apple AirPods Pro 3 Wireless Earbuds", price: "149.00"});
    // The desktop block alone leaves its screen-reader copy blank; the visible digits still carry the price.
    const desktop = html.replace(/<div id="corePrice_feature_div"[\s\S]*?<\/div> <\/div> <\/div> <\/div>\n/, "");
    expect(desktop).not.toContain("corePrice_feature_div");
    expect(readProductMetadata(desktop, page).price).toBe("149.00");
    // A product nobody sells new has empty price blocks, and the markup is only trusted on Amazon's own pages.
    expect(readProductMetadata(await fixture("amazon-product"), new URL("https://www.amazon.com/dp/B0CHWRXH8B")).price)
      .toBeUndefined();
    expect(readProductMetadata(html, new URL("https://shop.example.com/dp/B0FQFB8FMG")).price).toBeUndefined();
  });

  it("uses Amazon's largest listed picture when there is no high-resolution address", async () => {
    const html = (await fixture("amazon-product")).replace(/ data-old-hires="[^"]*"/, "");
    expect(readProductMetadata(html, new URL("https://www.amazon.com/dp/B0CHWRXH8B")).image)
      .toBe("https://m.media-amazon.com/images/I/51NRGHU2NoL._AC_SX679_.jpg");
  });

  it("reads Walmart's product, brand and price from its page state", async () => {
    expect(readProductMetadata(await fixture("walmart-product"), new URL("https://www.walmart.com/ip/x/5689919121")))
      .toMatchObject({
        title: "Pre-Owned Apple AirPods Pro 2 In-Ear Headphones with USB-C Charging Case, White",
        image: "https://i5.walmartimages.com/asr/f90de61f-f25c-4f57-89ef-3fd9ce4c9ed5.99de1b5fd79af78badaebc0cb3315528.jpeg",
        price: "229.99",
        brand: "Apple",
      });
  });

  it("reads a JSON-LD ProductGroup and its first variant's picture and price", async () => {
    expect(readProductMetadata(await fixture("nike-product-group"))).toMatchObject({
      title: "Air Jordan 3 Retro \"Space Jam\" Big Kids' Shoes",
      image: expect.stringContaining("b1e96ac9-4f11-4b82-8c72-bfb213f61d59"),
      price: "155.00",
      brand: "Jordan",
      imageSource: "json-ld",
    });
  });

  it("prefers the page's own Product over a ProductGroup, whose first variant may be another format", () => {
    const ld = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
    const html = `<!doctype html><title>Book</title>${ld({"@graph": [{
      "@type": "ProductGroup", name: "Whale Harbor", hasVariant: [{"@type": "Product", offers: {price: "14.99", priceCurrency: "USD"}}],
    }]})}${ld({"@type": "Product", name: "Whale Harbor (Hardcover)", offers: {price: "29.00", priceCurrency: "USD"}})}`;
    expect(readProductMetadata(html)).toMatchObject({title: "Whale Harbor (Hardcover)", price: "29.00"});
  });

  it("copies Amazon's page picture without asking for the public one", async () => {
    const html = Buffer.from(await fixture("amazon-product"));
    const jpeg = await picture(500, 500, "jpeg");
    const network = fakeNetwork((url) => url.hostname === "m.media-amazon.com"
      ? {body: jpeg, contentType: "image/jpeg"}
      : {body: html});
    const preview = await resolveLinkPreview("https://www.amazon.com/dp/B0CHWRXH8B", network);
    expect(preview).toMatchObject({brand: "Apple", store: "Amazon", productId: "B0CHWRXH8B"});
    expect(preview.image).toBeDefined();
    expect(network.request.mock.calls.map(([url]) => url.pathname))
      .toEqual(["/dp/B0CHWRXH8B", "/images/I/51NRGHU2NoL._AC_SL1500_.jpg"]);
  });
});

const uniqloPicture = (id: string) => (color: string) => `/UQ/ST3/us/imagesgoods/${id}/item/usgoods_${color}_${id}_3x4.jpg`;

describe("public store pictures", () => {
  it("fetches Amazon's picture by ASIN when the page is a robot check", async () => {
    const robot = Buffer.from(await wall("amazon-robot-check"));
    const jpeg = await picture(500, 500, "jpeg");
    const network = fakeNetwork((url) => url.hostname === "m.media-amazon.com"
      ? {body: jpeg, contentType: "image/jpeg"}
      : {body: robot});
    const preview = await resolveLinkPreview("https://www.amazon.com/Wool-Scarf/dp/B0CHWRXH8B/ref=sr_1_1?qid=1&th=1", network);
    expect(preview).toMatchObject({
      title: "Wool Scarf", url: "https://www.amazon.com/Wool-Scarf/dp/B0CHWRXH8B/ref=sr_1_1?qid=1&th=1",
    });
    expect(preview.title).not.toMatch(/amazon\.com|robot/i);
    expect((await sharp(preview.image).metadata()).format).toBe("webp");
    expect(network.request.mock.calls.at(-1)?.[0].href).toBe("https://m.media-amazon.com/images/P/B0CHWRXH8B.01.L.jpg");
    expect(console.info).toHaveBeenCalledExactlyOnceWith("Link preview", JSON.stringify({
      host: "www.amazon.com", outcome: "bot wall", picture: "store-image",
    }));
  });

  it("drops Amazon's 1×1 answer for an unknown ASIN", async () => {
    const pixel = await picture(1);
    const network = fakeNetwork((url) => url.hostname === "m.media-amazon.com"
      ? {body: pixel, contentType: "image/gif"}
      : {status: 503});
    const preview = await resolveLinkPreview("https://www.amazon.com/dp/B000000000", network);
    expect(preview.image).toBeUndefined();
    expect(network.request).toHaveBeenCalledTimes(2);
  });

  it("expands an Amazon short link under a robot check: the store's name, no product name, and the picture by ASIN", async () => {
    // What production saw on 2026-11-30: a.co hands over the ASIN, Amazon refuses its page to the server.
    const robot = Buffer.from(await wall("amazon-robot-check"));
    const jpeg = await picture(500, 500, "jpeg");
    const network = fakeNetwork((url) => url.hostname === "a.co"
      ? {status: 301, location: "https://www.amazon.com/dp/B0CHWRXH8B?ref=cm_sw_r_cso_cp_apin_dp_X&social_share=cm_sw_r_cso_cp_apin_dp_X&th=1"}
      : url.hostname === "m.media-amazon.com" ? {body: jpeg, contentType: "image/jpeg"} : {body: robot});
    const preview = await resolveLinkPreview("https://a.co/d/0aBcDeF", network);
    expect(preview).toMatchObject({store: "Amazon", icon: "amazon", productId: "B0CHWRXH8B", title: null, price: null});
    expect((await sharp(preview.image).metadata()).format).toBe("webp");
  });

  it("logs why Amazon's public picture was not used, without the link", async () => {
    const pixel = await picture(1);
    const network = fakeNetwork((url) => url.hostname === "m.media-amazon.com"
      ? {body: pixel, contentType: "image/gif"}
      : {status: 503});
    await resolveLinkPreview("https://www.amazon.com/dp/B000000000?secret=1", network);
    expect(console.info).toHaveBeenCalledExactlyOnceWith("Link preview", JSON.stringify({
      host: "www.amazon.com", outcome: "HTTP 503", picture: "none", fallback: "placeholder",
    }));
    vi.mocked(console.info).mockClear();
    await resolveLinkPreview("https://www.amazon.com/dp/B000000000", fakeNetwork(() => ({status: 403})));
    expect(console.info).toHaveBeenCalledExactlyOnceWith("Link preview", JSON.stringify({
      host: "www.amazon.com", outcome: "bot wall", picture: "none", fallback: "refused",
    }));
  });

  it("treats Amazon's other countries and short links as Amazon", async () => {
    const network = fakeNetwork((url) => url.hostname === "a.co"
      ? {status: 301, location: "https://www.amazon.ca/dp/1998467171?ref=cm_sw_r_ffobk_cp_ud_dp_X&bestFormat=true"}
      : {status: 403});
    await expect(resolveLinkPreview("https://a.co/d/1B1OxUf", network)).resolves.toMatchObject({
      store: "Amazon", icon: "amazon", productId: "1998467171", url: "https://www.amazon.ca/dp/1998467171?bestFormat=true",
    });
    for (const host of ["www.amazon.co.uk", "www.amazon.com.mx", "amzn.eu"]) {
      await expect(linkPreviewFromUrl(`https://${host}/Wool-Scarf/dp/B0CHWRXH8B`, network)).resolves
        .toMatchObject({store: "Amazon", title: "Wool Scarf", productId: "B0CHWRXH8B"});
    }
    await expect(linkPreviewFromUrl("https://www.notamazon.com/dp/B0CHWRXH8B", network)).resolves
      .toMatchObject({store: "notamazon.com", icon: "store"});
  });

  it("fetches Best Buy's picture by SKU, and refuses its placeholder", async () => {
    const jpeg = await picture(400, 400, "jpeg");
    const placeholder = await picture(1000);
    const network = fakeNetwork((url) => {
      if (url.hostname !== "pisces.bbystatic.com") return {status: 403};
      return url.pathname.endsWith("/6447/6447382_sd.jpg")
        ? {body: jpeg, contentType: "image/jpeg"}
        : {body: placeholder, contentType: "image/png"};
    });
    const found = await resolveLinkPreview("https://www.bestbuy.com/site/airpods-pro-2/6447382.p?skuId=6447382", network);
    expect(found).toMatchObject({store: "Best Buy", title: "Airpods Pro 2", productId: "6447382"});
    expect(found.image).toBeDefined();
    const missing = await resolveLinkPreview("https://www.bestbuy.com/site/gift/9999999.p", network);
    expect(missing.image).toBeUndefined();
  });

  it("fetches Best Buy's picture by SKU from its newer product address, after the page times out", async () => {
    const overall = new AbortController();
    const page = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(overall.signal).mockReturnValueOnce(page.signal);
    const jpeg = await picture(400, 400, "jpeg");
    const network = fakeNetwork((url) => url.hostname === "pisces.bbystatic.com" && url.pathname.endsWith("/6691/6691914_sd.jpg")
      ? {body: jpeg, contentType: "image/jpeg"}
      : {status: 404});
    network.lookup.mockReturnValueOnce(new Promise(() => {}));
    const link = "https://www.bestbuy.com/product/sonos-era-100-sl-wifi-and-bluetooth-wireless-all-in-one-speaker-pair-white/" +
      "J39H378SKW/sku/6691914";
    const preview = resolveLinkPreview(link, network);
    page.abort(new DOMException("Timed out", "TimeoutError"));
    await expect(preview).resolves.toMatchObject({
      store: "Best Buy", productId: "6691914", url: link,
      title: "Sonos Era 100 Sl Wifi and Bluetooth Wireless All in One Speaker Pair White",
    });
    expect((await preview).image).toBeDefined();
    expect(console.info).toHaveBeenCalledExactlyOnceWith("Link preview", JSON.stringify({
      host: "www.bestbuy.com", outcome: "timeout", picture: "store-image",
    }));
  });

  it("fetches UNIQLO's picture by product number and the link's color, and refuses an unknown one", async () => {
    const jpeg = await picture(300, 400, "jpeg");
    const network = fakeNetwork((url) => {
      if (url.hostname !== "image.uniqlo.com") return {status: 403};
      return url.pathname === "/UQ/ST3/us/imagesgoods/422992/item/usgoods_09_422992_3x4.jpg"
        ? {body: jpeg, contentType: "image/jpeg"}
        : {status: 404, body: Buffer.from("<html>Not Found</html>"), contentType: "text/html; charset=UTF-8"};
    });
    const found = await resolveLinkPreview(
      "https://www.uniqlo.com/us/en/products/E422992-000/00?colorDisplayCode=09&sizeDisplayCode=003", network,
    );
    expect(found).toMatchObject({
      store: "UNIQLO", icon: "uniqlo", productId: "422992", title: null,
      url: "https://www.uniqlo.com/us/en/products/E422992-000/00?colorDisplayCode=09&sizeDisplayCode=003",
    });
    expect((await sharp(found.image).metadata()).format).toBe("webp");
    expect(network.request.mock.calls.at(-1)?.[0].href)
      .toBe("https://image.uniqlo.com/UQ/ST3/us/imagesgoods/422992/item/usgoods_09_422992_3x4.jpg");
    expect(console.info).toHaveBeenLastCalledWith("Link preview", JSON.stringify({
      host: "www.uniqlo.com", outcome: "bot wall", picture: "store-image",
    }));
    network.request.mockClear();
    const missing = await resolveLinkPreview("https://www.uniqlo.com/us/en/products/E999999-000/00?colorDisplayCode=09", network);
    expect(missing.image).toBeUndefined();
    expect(network.request.mock.calls.slice(1).map(([url]) => url.pathname))
      .toEqual([uniqloPicture("999999")("09")]);
  });

  it("searches colors for plain UNIQLO links but keeps an explicitly requested color", async () => {
    // From image.uniqlo.com, 2026-11-29: 478965 comes in these colors; 475296 (05 09 30 69) is shown without black.
    const colors: Record<string, string[]> = {"478965": ["01", "04", "08", "09", "15", "19", "32"], "475296": ["05", "30", "69"]};
    const jpeg = await picture(300, 400, "jpeg");
    const network = fakeNetwork((url) => {
      if (url.hostname !== "image.uniqlo.com") return {status: 403};
      const [, color, id] = /usgoods_(\d{2})_(\d{6})_3x4\.jpg$/.exec(url.pathname) ?? [];
      return colors[id]?.includes(color)
        ? {body: jpeg, contentType: "image/jpeg"}
        : {status: 404, body: Buffer.from("<html>Not Found</html>"), contentType: "text/html; charset=UTF-8"};
    });
    const tried = () => network.request.mock.calls.slice(1).map(([url]) => url.pathname);
    const plain = await resolveLinkPreview("https://www.uniqlo.com/us/en/products/E478965-000/00", network);
    expect(plain.image).toBeDefined();
    expect(tried()).toEqual([uniqloPicture("478965")("09")]);
    network.request.mockClear();
    const navy = await resolveLinkPreview("https://www.uniqlo.com/us/en/products/E475296-000/00", network);
    expect(navy.image).toBeDefined();
    expect(tried()).toEqual(["09", "00", "69"].map(uniqloPicture("475296")));
    network.request.mockClear();
    const gone = await resolveLinkPreview("https://www.uniqlo.com/us/en/products/E475296-000/00?colorDisplayCode=56", network);
    expect(gone.image).toBeUndefined();
    expect(tried()).toEqual([uniqloPicture("475296")("56")]);
  });

  it.each([
    {status: 200, format: "jpeg", width: 40, accepted: true},
    {status: 404, format: "jpeg", width: 40, accepted: false},
    {status: 201, format: "jpeg", width: 40, accepted: false},
    {status: 200, format: "jpeg", width: 39, accepted: false},
    {status: 200, format: "png", width: 300, accepted: false},
  ] as const)("checks each UNIQLO picture it guesses for a plain link ($status, $format, $width pixels)", async ({status, format, width, accepted}) => {
    const body = await picture(width, 400, format);
    const network = fakeNetwork((url) => url.hostname === "image.uniqlo.com"
      ? {status, body, contentType: `image/${format}`}
      : {status: 403});
    const preview = await resolveLinkPreview("https://www.uniqlo.com/us/en/products/E422992-000/00", network);
    expect(preview).toMatchObject({store: "UNIQLO", productId: "422992"});
    // An accepted picture ends the search; a refused one moves on to the next likely color.
    expect(network.request.mock.calls.slice(1).map(([url]) => url.pathname))
      .toEqual((accepted ? ["09"] : ["09", "00", "69", "01", "08", "03", "30", "32"]).map(uniqloPicture("422992")));
    if (accepted) {
      expect(preview.image).toBeDefined();
      expect((await sharp(preview.image).metadata()).format).toBe("webp");
    } else {
      expect(preview.image).toBeUndefined();
    }
  });

  it.each([
    ["outside the US store", "https://www.uniqlo.com/uk/en/products/E422992-000/00?colorDisplayCode=09"],
    ["with a color that is not a code", "https://www.uniqlo.com/us/en/products/E422992-000/00?colorDisplayCode=../09"],
  ])("asks for no UNIQLO picture for a link %s", async (_case, link) => {
    const network = fakeNetwork(() => ({status: 403}));
    const preview = await resolveLinkPreview(link, network);
    expect(preview).toMatchObject({store: "UNIQLO", productId: "422992", image: undefined});
    expect(network.request).toHaveBeenCalledTimes(1);
  });

  it("copies UNIQLO's page picture and name when the page answers", async () => {
    const html = Buffer.from(await fixture("uniqlo-product"));
    const jpeg = await picture(300, 400, "jpeg");
    const network = fakeNetwork((url) => url.hostname === "image.uniqlo.com"
      ? {body: jpeg, contentType: "image/jpeg"}
      : {body: html});
    const preview = await resolveLinkPreview("https://www.uniqlo.com/us/en/products/E422992-000/00?colorDisplayCode=00", network);
    expect(preview).toMatchObject({store: "UNIQLO", title: "Crew Neck T-Shirt", price: "19.90", brand: "UNIQLO"});
    expect(preview.image).toBeDefined();
    expect(network.request).toHaveBeenCalledTimes(2);
    expect(network.request.mock.calls[1][0].pathname).toBe("/UQ/ST3/us/imagesgoods/422992/sub/usgoods_422992_sub3_3x4.jpg");
  });

  it("asks for no public picture once the page gave one, or for a store without one", async () => {
    const network = fakeNetwork(() => ({status: 403}));
    await resolveLinkPreview("https://www.target.com/p/winter-mug/-/A-12345", network);
    expect(network.request).toHaveBeenCalledTimes(1);
  });
});

describe("reading responses", () => {
  const stream = (bytes: Buffer, chunk = 64 * 1024) => {
    const source = new PassThrough();
    for (let i = 0; i < bytes.length; i += chunk) source.write(bytes.subarray(i, i + chunk));
    source.end();
    return source;
  };

  it.each([
    ["gzip", gzipSync],
    ["br", brotliCompressSync],
  ])("decodes a %s body", async (encoding, compress) => {
    const page = Buffer.from(await fixture("product"));
    await expect(readBody(stream(compress(page)), encoding, 1024 * 1024))
      .resolves.toEqual({body: page, truncated: false});
  });

  it("stops a compressed body at the limit however far it would expand", async () => {
    const bomb = gzipSync(Buffer.alloc(64 * 1024 * 1024));
    expect(bomb.length).toBeLessThan(MAX_PAGE_BYTES);
    const {body, truncated} = await readBody(stream(bomb), "gzip", MAX_PAGE_BYTES);
    expect(truncated).toBe(true);
    expect(body.length).toBe(MAX_PAGE_BYTES);
  });

  it("reads an uncompressed body and refuses an unknown encoding", async () => {
    await expect(readBody(stream(Buffer.from("hello")), undefined, 3)).resolves.toEqual({
      body: Buffer.from("hel"), truncated: true,
    });
    await expect(readBody(stream(Buffer.from("hello")), "zstd", 10)).rejects.toThrow("Unsupported content encoding");
  });
});

describe("preview diagnostics", () => {
  it("logs only the host, outcome and successfully copied picture's source", async () => {
    const html = Buffer.from(await fixture("walmart-product"));
    const jpeg = await picture(40, 40, "jpeg");
    const network = fakeNetwork((url) => url.hostname === "i5.walmartimages.com"
      ? {body: jpeg, contentType: "image/jpeg"}
      : {body: html});
    await resolveLinkPreview("https://www.walmart.com/ip/Secret-Gift/5689919121?private=secret#private", network);
    expect(console.info).toHaveBeenCalledExactlyOnceWith("Link preview", JSON.stringify({
      host: "www.walmart.com", outcome: "filled", picture: "store-page",
    }));
  });

  it.each([
    [200, "<title>Robot Check</title>", "bot wall"],
    [403, "", "bot wall"],
    [429, "", "bot wall"],
    [503, "", "HTTP 503"],
    [404, "", "HTTP 404"],
    [200, "<!doctype html><html><body></body></html>".padEnd(100), "no metadata"],
  ])("logs only approved fields for status %s", async (status, body, outcome) => {
    await resolveLinkPreview("https://shop.example.com/private-gift?token=secret", fakeNetwork(() => ({
      status, body: Buffer.from(body),
    })));
    expect(console.info).toHaveBeenCalledExactlyOnceWith("Link preview", JSON.stringify({
      host: "shop.example.com", outcome, picture: "none",
    }));
  });

  it("reports a timeout when the page never answers", async () => {
    const overall = new AbortController();
    const page = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(overall.signal).mockReturnValueOnce(page.signal);
    const network = fakeNetwork();
    network.lookup.mockReturnValueOnce(new Promise(() => {}));
    const preview = resolveLinkPreview("https://shop.example.com/private-gift?token=secret", network);
    page.abort(new DOMException("Timed out", "TimeoutError"));
    await preview;
    expect(console.info).toHaveBeenCalledExactlyOnceWith("Link preview", JSON.stringify({
      host: "shop.example.com", outcome: "timeout", picture: "none",
    }));
  });

  it("does not report a page timeout when its picture takes the remaining time", async () => {
    const overall = new AbortController();
    const page = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(overall.signal).mockReturnValueOnce(page.signal);
    const html = Buffer.from(await fixture("product"));
    const png = await picture(40);
    const network = fakeNetwork((url) => {
      if (url.pathname !== "/scarf.png") return {body: html};
      page.abort(new DOMException("Timed out", "TimeoutError"));
      return {body: png, contentType: "image/png"};
    });
    await resolveLinkPreview("https://shop.example.com/gift", network);
    expect(console.info).toHaveBeenCalledExactlyOnceWith("Link preview", JSON.stringify({
      host: "shop.example.com", outcome: "filled", picture: "json-ld",
    }));
  });

  it("does not report a picture source when the image could not be copied", async () => {
    const html = Buffer.from(await fixture("product"));
    const network = fakeNetwork((url) => url.pathname === "/scarf.png" ? {status: 404} : {body: html});
    await resolveLinkPreview("https://shop.example.com/gift", network);
    expect(console.info).toHaveBeenCalledExactlyOnceWith("Link preview", JSON.stringify({
      host: "shop.example.com", outcome: "filled", picture: "none",
    }));
  });
});

describe("store link clean-up", () => {
  it("drops a supported store's tracking only from its page request", () => {
    expect(cleanPageLink(new URL(
      "https://www.amazon.com/Wool-Scarf/dp/B0CHWRXH8B/ref=sr_1_3?crid=2X&keywords=scarf&qid=17&sr=8-3&th=1&psc=1",
    )).href).toBe("https://www.amazon.com/Wool-Scarf/dp/B0CHWRXH8B?th=1&psc=1");
    expect(cleanPageLink(new URL(
      "https://www.walmart.com/ip/Fuzzy-Blanket/12345?athbdg=L1600&athcpid=12345&from=/search&selectedSellerId=0",
    )).href).toBe("https://www.walmart.com/ip/Fuzzy-Blanket/12345?selectedSellerId=0");
  });

  it.each([
    ["amazon.com", ["pd_rd_w", "pf_rd_p", "content-id", "sp_csd", "qid", "sr", "keywords", "crid", "sprefix",
      "dib", "dib_tag", "_encoding", "spia", "social_share", "starsleft", "skiptwisterog", "linkid"]],
    ["walmart.com", ["athbdg", "athcpid", "adsredirect", "from", "sid", "wmlspartner", "affiliates_ad_id",
      "campaign_id", "sourceid", "veh", "wl13", "clickid", "classtype", "athena", "wmlsclickid"]],
  ])("scopes %s placement keys to page requests on that store", (host, keys) => {
    const input = new URL(`https://${host}/gift?variant=blue&selectedSellerId=0&gbraid=keep`);
    for (const key of keys) input.searchParams.set(key.toUpperCase(), "tracking");
    expect(cleanPageLink(input).href).toBe(`https://${host}/gift?variant=blue&selectedSellerId=0&gbraid=keep`);
    expect(cleanLink(input)).toBe(input.href);
    input.hostname = `${host}.example.com`;
    expect(cleanPageLink(input).href).toBe(input.href);
  });

  it.each([
    [
      "amazon-product",
      "https://www.amazon.com/Wool-Scarf/dp/B0CHWRXH8B/ref=sr_1_3?crid=2X&qid=17&th=1&psc=1&gbraid=x",
      "https://www.amazon.com/Wool-Scarf/dp/B0CHWRXH8B?th=1&psc=1&gbraid=x",
    ],
    [
      "walmart-product",
      "https://www.walmart.com/ip/Fuzzy-Blanket/12345?athbdg=L1600&from=%2Fsearch&selectedSellerId=0&gbraid=x",
      "https://www.walmart.com/ip/Fuzzy-Blanket/12345?selectedSellerId=0&gbraid=x",
    ],
  ])("preserves v2 saved links while reading %s through a cleaned request", async (name, saved, fetched) => {
    const input = `${saved.replace("from=%2Fsearch", "from=/search")}&UTM_source=share&tag=affiliate`;
    const html = Buffer.from(await fixture(name));
    const png = await picture(40);
    const network = fakeNetwork((url) => {
      if (url.href === fetched) return {body: html};
      if (["m.media-amazon.com", "i5.walmartimages.com"].includes(url.hostname)) {
        return {body: png, contentType: "image/png"};
      }
      return {status: 404};
    });
    expect(cleanLink(new URL(input))).toBe(saved);
    expect(safeStoredLink(input)).toBe(saved);
    await expect(linkPreviewFromUrl(input, network)).resolves.toMatchObject({url: saved});
    const preview = await resolveLinkPreview(input, network);
    expect(preview).toMatchObject({url: saved, brand: "Apple"});
    expect(preview.image).toBeDefined();
    expect(network.request.mock.calls[0][0].href).toBe(fetched);
  });

  it.each([
    "https://shop.example.com/gift/ref=home?sr=2&gbraid=x",
    "https://www.target.com/p/gift/-/A-12345?clkid=x&lnk=y&afid=z&cpng=c&adgroup=a&tcid=t&content_id=i",
  ])("leaves unsupported cleanup out of %s", async (input) => {
    const network = fakeNetwork();
    await expect(resolveLinkPreview(input, network)).resolves.toMatchObject({url: input});
    expect(network.request.mock.calls[0][0].href).toBe(input);
  });

  it("cleans redirect destinations for fetching while retaining their saved address", async () => {
    const target = "https://www.amazon.com/dp/B0CHWRXH8B/ref=share?sr=2&th=1&tag=affiliate";
    const network = fakeNetwork((url) => url.hostname === "a.co"
      ? {status: 302, location: target}
      : {status: 403});
    await expect(resolveLinkPreview("https://a.co/gift", network)).resolves.toMatchObject({
      url: target.replace("&tag=affiliate", ""),
    });
    expect(network.request.mock.calls[1][0].href).toBe("https://www.amazon.com/dp/B0CHWRXH8B?th=1");
  });

  it("resolves a relative redirect against the address actually fetched", async () => {
    const network = fakeNetwork((url) => url.pathname === "/dp/B0CHWRXH8B"
      ? {status: 302, location: "next?sr=2&th=1"}
      : {status: 503});
    await expect(resolveLinkPreview("https://www.amazon.com/dp/B0CHWRXH8B/ref=share", network)).resolves.toMatchObject({
      url: "https://www.amazon.com/dp/next?sr=2&th=1",
    });
    expect(network.request.mock.calls.map(([url]) => url.href)).toEqual([
      "https://www.amazon.com/dp/B0CHWRXH8B", "https://www.amazon.com/dp/next?th=1",
    ]);
  });

  it("resolves relative pictures against the cleaned page address", async () => {
    const html = Buffer.from((await fixture("product")).replace("/scarf.png", "scarf.png"));
    const png = await picture(40);
    const network = fakeNetwork((url) => url.pathname === "/dp/scarf.png"
      ? {body: png, contentType: "image/png"}
      : {body: html});
    const saved = "https://www.amazon.com/dp/B0CHWRXH8B/ref=share?sr=2";
    const preview = await resolveLinkPreview(saved, network);
    expect(preview.url).toBe(saved);
    expect(preview.image).toBeDefined();
    expect(network.request.mock.calls.map(([url]) => url.pathname)).toEqual(["/dp/B0CHWRXH8B", "/dp/scarf.png"]);
  });

  it("does not alter a picture's path or signed query on a supported store", async () => {
    const input = "https://www.amazon.com/images/ref=signed?sr=2&tag=signature&utm_source=signature";
    const network = fakeNetwork();
    await fetchPreview(new URL(input), AbortSignal.timeout(1000), "image", network);
    expect(network.request.mock.calls[0][0].href).toBe(input);
  });
});
