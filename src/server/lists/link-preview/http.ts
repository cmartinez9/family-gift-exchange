import "server-only";
import {lookup} from "node:dns/promises";
import {request as requestHttp} from "node:http";
import {request as requestHttps} from "node:https";
import {isIP} from "node:net";
import type {Readable} from "node:stream";
import {createBrotliDecompress, createGunzip, createInflate} from "node:zlib";
import {isPublicAddress, LinkError, relatedLink, urlHostname} from "./url";

/** The most image bytes copied; a larger image is dropped. */
export const MAX_PREVIEW_BYTES = 2 * 1024 * 1024;
/** The most page bytes read, after decompression; the rest of a longer page is left unread. */
export const MAX_PAGE_BYTES = 3 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const redirectStatuses = new Set([301, 302, 303, 307, 308]);

// An honest, browser-compatible identity. Stores refuse far more often when the request names no language.
const requestHeaders = {
  "Accept-Encoding": "gzip, deflate, br",
  "Accept-Language": "en-US,en;q=0.9",
  "User-Agent": "Mozilla/5.0 (compatible; Family-Gift-Exchange-Link-Preview/2.0)",
};
const accepts = {
  page: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  // Plain `image/*`: an image server then sends its original format, which a fallback's miss check reads.
  image: "image/*",
};

type Address = {address: string; family: number};
export type PreviewKind = keyof typeof accepts;

export type PreviewResponse = {
  status: number;
  contentType?: string;
  location?: string;
  body: Buffer;
  /** The body stopped at the byte limit. */
  truncated?: boolean;
};

export interface PreviewNetwork {
  lookup(hostname: string): Promise<Address[]>;
  request(url: URL, address: Address, signal: AbortSignal, kind: PreviewKind): Promise<PreviewResponse>;
}

function decoderFor(encoding: string | undefined) {
  switch (encoding?.trim().toLowerCase() || "identity") {
    case "identity": return undefined;
    case "gzip": case "x-gzip": return createGunzip();
    case "deflate": return createInflate();
    case "br": return createBrotliDecompress();
    default: return null;
  }
}

/**
 * Reads a response body, decompressing it, and stops once `limit` decoded bytes have arrived, so a small
 * compressed response cannot expand without bound.
 */
export function readBody(source: Readable, encoding: string | undefined, limit: number) {
  return new Promise<{body: Buffer; truncated: boolean}>((resolve, reject) => {
    const decoder = decoderFor(encoding);
    if (decoder === null) {
      source.destroy();
      reject(new Error("Unsupported content encoding"));
      return;
    }
    const stream: Readable = decoder ? source.pipe(decoder) : source;
    const chunks: Buffer[] = [];
    let length = 0;
    let done = false;
    const finish = (truncated: boolean) => {
      if (done) return;
      done = true;
      resolve({body: Buffer.concat(chunks, length), truncated});
    };
    source.on("error", (error) => done || reject(error));
    if (decoder) decoder.on("error", (error) => done || reject(error));
    stream.on("data", (chunk: Buffer) => {
      if (done) return;
      const room = limit - length;
      if (chunk.length > room) {
        chunks.push(chunk.subarray(0, room));
        length = limit;
        finish(true);
        source.destroy();
        decoder?.destroy();
        return;
      }
      chunks.push(chunk);
      length += chunk.length;
    });
    stream.on("end", () => finish(false));
  });
}

const defaultNetwork: PreviewNetwork = {
  lookup: (hostname) => lookup(hostname, {all: true}),
  request(url, address, signal, kind) {
    return new Promise((resolve, reject) => {
      const secure = url.protocol === "https:";
      const request = secure ? requestHttps : requestHttp;
      const hostname = urlHostname(url);
      const limit = kind === "image" ? MAX_PREVIEW_BYTES : MAX_PAGE_BYTES;
      // Connect to the checked IP while preserving the site's Host and TLS identity.
      const outgoing = request({
        agent: false,
        hostname: address.address,
        family: address.family,
        port: url.port || (secure ? 443 : 80),
        path: url.pathname + url.search,
        servername: isIP(hostname) ? "" : hostname,
        signal,
        headers: {Host: url.host, Accept: accepts[kind], ...requestHeaders},
      }, (response) => {
        const headers = {
          status: response.statusCode ?? 0,
          location: response.headers.location,
          contentType: response.headers["content-type"],
        };
        if (headers.status !== 200) {
          response.destroy();
          resolve({...headers, body: Buffer.alloc(0)});
          return;
        }
        const encoding = response.headers["content-encoding"];
        if (kind === "image" && !encoding && Number(response.headers["content-length"]) > limit) {
          response.destroy();
          reject(new Error("Preview response exceeds the byte limit"));
          return;
        }
        readBody(response, encoding, limit).then(({body, truncated}) => {
          resolve({...headers, body, truncated});
        }, reject);
      });
      outgoing.on("error", reject);
      outgoing.end();
    });
  },
};

function beforeAbort<T>(signal: AbortSignal, start: () => Promise<T>) {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, {once: true});
    Promise.resolve().then(start).then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", abort);
    });
  });
}

async function checkedAddress(url: URL, signal: AbortSignal, network: PreviewNetwork) {
  const hostname = urlHostname(url);
  const literal = isIP(hostname);
  const addresses = literal
    ? [{address: hostname, family: literal}]
    : await beforeAbort(signal, () => network.lookup(hostname));
  if (addresses.some(({address, family}) => isIP(address) !== family || !isPublicAddress(address))) {
    throw new LinkError("unsafe-link");
  }
  const address = addresses.find((entry) => entry.family === 4) ?? addresses[0];
  if (!address) throw new Error("Preview hostname has no address");
  return address;
}

/**
 * Rejects a link whose host resolves to a private address, without loading the page. A lookup that fails
 * or runs out of time lets the link through: the page fetch checks every address again before connecting.
 */
export async function checkLinkHost(url: URL, signal: AbortSignal, network = defaultNetwork) {
  try {
    await checkedAddress(url, signal, network);
  } catch (error) {
    if (error instanceof LinkError) throw error;
  }
}

export type PreviewFetch = {
  /** The last address requested. */
  url: URL;
  /** The address that redirected to `url`, when there was one. */
  previous?: URL;
  hops: number;
  response?: PreviewResponse;
};

/**
 * Follows a link's redirects, checking every address. A page longer than MAX_PAGE_BYTES is cut there;
 * an image longer than MAX_PREVIEW_BYTES is dropped.
 */
export async function fetchPreview(
  initial: URL, signal: AbortSignal, kind: PreviewKind, network = defaultNetwork,
): Promise<PreviewFetch> {
  let url = initial;
  let previous: URL | undefined;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let response;
    try {
      const address = await checkedAddress(url, signal, network);
      response = await beforeAbort(signal, () => network.request(url, address, signal, kind));
    } catch (error) {
      if (error instanceof LinkError) throw error;
      return {url, previous, hops: hop};
    }
    if (!redirectStatuses.has(response.status) || !response.location) {
      return {url, previous, hops: hop, response: kind === "page" ? cutPage(response) : wholeImage(response)};
    }
    if (hop === MAX_REDIRECTS) return {url, previous, hops: hop};
    previous = url;
    url = relatedLink(response.location, url);
  }
  return {url, previous, hops: MAX_REDIRECTS};
}

function cutPage(response: PreviewResponse): PreviewResponse {
  if (response.body.length <= MAX_PAGE_BYTES) return response;
  return {...response, body: response.body.subarray(0, MAX_PAGE_BYTES), truncated: true};
}

function wholeImage(response: PreviewResponse) {
  return response.truncated || response.body.length > MAX_PREVIEW_BYTES ? undefined : response;
}
