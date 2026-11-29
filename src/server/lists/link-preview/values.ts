import type {DefaultTreeAdapterTypes} from "parse5";
import {usdAmount} from "../validation";

export type RecordValue = Record<string, unknown>;
export const record = (value: unknown): RecordValue =>
  value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};
export const first = (value: unknown) => Array.isArray(value) ? value[0] : value;
export const asText = (value: unknown) => typeof value === "string" ? value.trim() || undefined : undefined;

export function displayPrice(value: unknown, currency: unknown) {
  if (currency && currency !== "USD") return undefined;
  const price = String(value ?? "").trim().replace(/^\$\s*/, "");
  const amount = /^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(price) ? price.replaceAll(",", "") : price;
  return usdAmount(amount) ?? undefined;
}

/** All the text inside an element, its descendants' included, without script or style text. */
export function deepText(node: DefaultTreeAdapterTypes.Node): string {
  if (node.nodeName === "#text") return (node as DefaultTreeAdapterTypes.TextNode).value;
  if (!("childNodes" in node) || node.nodeName === "script" || node.nodeName === "style") return "";
  return node.childNodes.map(deepText).join("");
}
