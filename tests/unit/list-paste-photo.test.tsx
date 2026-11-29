// @vitest-environment jsdom
import {randomUUID} from "node:crypto";
import {act, type ReactNode} from "react";
import {createRoot, type Root} from "react-dom/client";
import {NextIntlClientProvider} from "next-intl";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import en from "../../messages/en.json";
import {saveItem} from "../../src/app/[locale]/lists/actions";
import {ItemForm} from "../../src/app/[locale]/lists/item-form";

vi.mock("../../src/app/[locale]/lists/actions", () => ({saveItem: vi.fn()}));
vi.mock("@/i18n/navigation", () => ({useRouter: () => ({refresh: vi.fn()})}));

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const copiedPhoto = () => new File([png], "image.png", {type: "image/png"});
let ownerId: string;
let container: HTMLDivElement;
let root: Root;

async function render(node: ReactNode) {
  await act(async () => root.render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="America/Chicago">{node}</NextIntlClientProvider>,
  ));
}

function button(label: string) {
  return [...container.querySelectorAll<HTMLButtonElement>("button")].find((entry) => entry.textContent === label)!;
}

/** What the Async Clipboard API returns, such as Safari's copied picture with its own address. */
function clipboardHolds(...items: {types: string[]; data?: Record<string, Blob>}[]) {
  const read = vi.fn(async () => items.map(({types, data = {}}) => ({types, getType: async (type: string) => data[type]})));
  Object.defineProperty(navigator, "clipboard", {configurable: true, value: {read}});
  return read;
}

async function paste(target: Element, data: {text?: string; files?: File[]}) {
  const event = new Event("paste", {bubbles: true, cancelable: true});
  Object.assign(event, {clipboardData: {getData: () => data.text ?? "", files: data.files ?? []}});
  await act(async () => target.dispatchEvent(event));
  return event;
}

async function savedForm() {
  vi.mocked(saveItem).mockResolvedValue({status: "saved"});
  await act(async () => container.querySelector("form")!.requestSubmit());
  return vi.mocked(saveItem).mock.calls[0][5] as FormData;
}

const picture = () => container.querySelector("img")?.getAttribute("src");
const alert = () => container.querySelector('[role="alert"]')?.textContent;

beforeEach(() => {
  vi.resetAllMocks();
  ownerId = randomUUID();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn());
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:pasted");
    static revokeObjectURL = vi.fn();
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  Reflect.deleteProperty(navigator, "clipboard");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each(["link", "photo"] as const)("pastes a copied picture as the %s item's photo only when asked", async (kind) => {
  const read = clipboardHolds({types: ["text/uri-list", "image/png"], data: {"image/png": copiedPhoto()}});
  await render(<ItemForm ownerId={ownerId} kind={kind} />);
  expect(read).not.toHaveBeenCalled();
  await act(async () => button(en.lists.pastePhoto).click());
  expect(read).toHaveBeenCalledOnce();
  expect(picture()).toBe("blob:pasted");
  expect(alert()).toBeUndefined();
  if (kind === "link") {
    await act(async () => {
      const field = container.querySelector<HTMLTextAreaElement>('textarea[name="link"]')!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "shop.example.com/scarf");
      field.dispatchEvent(new Event("input", {bubbles: true}));
    });
  } else {
    await act(async () => {
      const field = container.querySelector<HTMLInputElement>('input[name="title"]')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Scarf");
      field.dispatchEvent(new Event("input", {bubbles: true}));
    });
  }
  const photo = (await savedForm()).get("photo");
  expect(photo).toBeInstanceOf(File);
  expect((photo as File).type).toBe("image/png");
  expect((photo as File).name).toBe("pasted.png");
});

it("says how to copy a picture when the clipboard holds none", async () => {
  clipboardHolds({types: ["text/plain"], data: {"text/plain": new Blob(["https://shop.example.com/scarf"])}});
  await render(<ItemForm ownerId={ownerId} kind="link" />);
  await act(async () => button(en.lists.pastePhoto).click());
  expect(alert()).toBe(en.lists.feedback["no-pasted-photo"]);
  expect(picture()).toBeUndefined();
});

it.each([
  ["has no Clipboard API", () => {}],
  ["is refused or dismissed", () => {
    Object.defineProperty(navigator, "clipboard", {configurable: true, value: {read: vi.fn().mockRejectedValue(new DOMException("", "NotAllowedError"))}});
  }],
])("gives the same help when the browser %s", async (_case, setUp) => {
  setUp();
  await render(<ItemForm ownerId={ownerId} kind="photo" />);
  await act(async () => button(en.lists.pastePhoto).click());
  expect(alert()).toBe(en.lists.feedback["no-pasted-photo"]);
});

it("takes a picture pasted into the link field as the photo, not as the link", async () => {
  await render(<ItemForm ownerId={ownerId} kind="link" />);
  const field = container.querySelector<HTMLTextAreaElement>('textarea[name="link"]')!;
  const event = await paste(field, {text: "https://images.example.com/scarf.png", files: [copiedPhoto()]});
  expect(event.defaultPrevented).toBe(true);
  expect(picture()).toBe("blob:pasted");
  expect(field.value).toBe("");
  expect(fetch).not.toHaveBeenCalled();
});

it("leaves a pasted link or note text alone", async () => {
  await render(<ItemForm ownerId={ownerId} kind="link" />);
  const note = container.querySelector<HTMLTextAreaElement>('textarea[name="note"]')!;
  const event = await paste(note, {text: "Forest green"});
  expect(event.defaultPrevented).toBe(false);
  expect(picture()).toBeUndefined();
});
