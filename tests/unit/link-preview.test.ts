import {readFile} from "node:fs/promises";
import {PassThrough} from "node:stream";
import {brotliCompressSync, gzipSync} from "node:zlib";
import fc from "fast-check";
import sharp from "sharp";
import {beforeEach, describe, expect, it, vi} from "vitest";
import {linkPreviewFromUrl, resolveLinkPreview} from "../../src/server/lists/link-preview";
import {
  MAX_PAGE_BYTES, MAX_PREVIEW_BYTES, readBody, type PreviewNetwork, type PreviewResponse,
} from "../../src/server/lists/link-preview/http";
import {botWall, readProductMetadata} from "../../src/server/lists/link-preview/metadata";
import {cleanLink, parseLink} from "../../src/server/lists/link-preview/url";

vi.mock("server-only", () => ({}));

beforeEach(() => {
  // Each preview logs one diagnostic line; keep test output quiet.
  vi.spyOn(console, "info").mockImplementation(() => {});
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
    ["www.etsy.com/listing/12345/woven-basket", "Etsy", "woven basket", "12345"],
    ["www.walmart.com/ip/Fuzzy-Blanket/12345", "Walmart", "Fuzzy Blanket", "12345"],
    ["www.target.com/p/Winter-Mug/-/A-12345", "Target", "Winter Mug", "12345"],
    ["www.costco.com/winter-boots.product.12345.html", "Costco", "winter boots", "12345"],
    ["www.bestbuy.com/site/music-player/12345.p", "Best Buy", "music player", "12345"],
    ["www.lego.com/en-us/product/winter-workshop-12345", "LEGO", "winter workshop", "12345"],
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

describe("saving a link before its page loads", () => {
  it("names the store and the item from the link alone, without requesting the page", async () => {
    const network = fakeNetwork();
    await expect(linkPreviewFromUrl("https://www.target.com/p/fleece-robe/-/A-12345?utm_source=x", network)).resolves.toEqual({
      url: "https://www.target.com/p/fleece-robe/-/A-12345", title: "fleece robe", price: null,
      store: "Target", icon: "target", productId: "12345",
    });
    await expect(linkPreviewFromUrl("Look at this mug https://shop.example.com/p/123", network))
      .resolves.toMatchObject({title: "Look at this mug", store: "shop.example.com", icon: "store"});
    expect(network.lookup).toHaveBeenCalledTimes(2);
    expect(network.request).not.toHaveBeenCalled();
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

describe("public store pictures", () => {
  it("fetches Amazon's picture by ASIN when the page is a robot check", async () => {
    const robot = Buffer.from(await wall("amazon-robot-check"));
    const jpeg = await picture(500, 500, "jpeg");
    const network = fakeNetwork((url) => url.hostname === "m.media-amazon.com"
      ? {body: jpeg, contentType: "image/jpeg"}
      : {body: robot});
    const preview = await resolveLinkPreview("https://www.amazon.com/Wool-Scarf/dp/B0CHWRXH8B/ref=sr_1_1?qid=1&th=1", network);
    expect(preview).toMatchObject({title: "Wool Scarf", url: "https://www.amazon.com/Wool-Scarf/dp/B0CHWRXH8B?th=1"});
    expect(preview.title).not.toMatch(/amazon\.com|robot/i);
    expect((await sharp(preview.image).metadata()).format).toBe("webp");
    expect(network.request.mock.calls.at(-1)?.[0].href).toBe("https://m.media-amazon.com/images/P/B0CHWRXH8B.01.L.jpg");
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
    expect(found).toMatchObject({store: "Best Buy", title: "airpods pro 2", productId: "6447382"});
    expect(found.image).toBeDefined();
    const missing = await resolveLinkPreview("https://www.bestbuy.com/site/gift/9999999.p", network);
    expect(missing.image).toBeUndefined();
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

  it("logs which store and source answered, without the product link", async () => {
    const html = Buffer.from(await fixture("walmart-product"));
    await resolveLinkPreview("https://www.walmart.com/ip/Secret-Gift/5689919121", fakeNetwork(() => ({body: html})));
    const line = vi.mocked(console.info).mock.calls.at(-1)?.join(" ") ?? "";
    expect(line).toContain("\"store\":\"Walmart\"");
    expect(line).toContain("\"wall\":\"none\"");
    expect(line).not.toMatch(/Secret|5689919121/);
  });
});

describe("store link clean-up", () => {
  it("drops a store's own tracking and keeps the choices that pick a product", () => {
    expect(cleanLink(new URL(
      "https://www.amazon.com/Wool-Scarf/dp/B0CHWRXH8B/ref=sr_1_3?crid=2X&keywords=scarf&qid=17&sr=8-3&th=1&psc=1",
    ))).toBe("https://www.amazon.com/Wool-Scarf/dp/B0CHWRXH8B?th=1&psc=1");
    expect(cleanLink(new URL(
      "https://www.walmart.com/ip/Fuzzy-Blanket/12345?athbdg=L1600&athcpid=12345&from=/search&selectedSellerId=0",
    ))).toBe("https://www.walmart.com/ip/Fuzzy-Blanket/12345?selectedSellerId=0");
    expect(cleanLink(new URL("https://shop.example.com/gift/ref=home?sr=2&gbraid=x"))).toBe(
      "https://shop.example.com/gift/ref=home?sr=2",
    );
  });
});
