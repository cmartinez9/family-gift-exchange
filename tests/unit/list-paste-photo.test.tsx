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

it.each(["picture", "empty", "denied"] as const)("disables saving and photo controls during a pending %s clipboard read", async (result) => {
  const read = clipboardHolds();
  const clipboard = Promise.withResolvers<Awaited<ReturnType<typeof read>>>();
  const photo = Promise.withResolvers<Blob>();
  read.mockReturnValueOnce(clipboard.promise);
  await render(<ItemForm ownerId={ownerId} kind="link" initial={{
    id: randomUUID(), title: "Scarf", note: null, price: null, url: "https://shop.example.com/scarf",
  }} />);
  const save = button(en.lists.saveItem);
  const choose = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const pastePicture = button(en.lists.pastePhoto);
  expect(save.disabled).toBe(false);
  await act(async () => pastePicture.click());
  expect(save.disabled).toBe(true);
  expect(choose.disabled).toBe(true);
  expect(pastePicture.disabled).toBe(true);
  await act(async () => save.click());
  expect(saveItem).not.toHaveBeenCalled();

  await act(async () => {
    if (result === "denied") clipboard.reject(new DOMException("", "NotAllowedError"));
    else clipboard.resolve(result === "picture" ? [{types: ["image/png"], getType: () => photo.promise}] : []);
  });
  if (result === "picture") {
    expect(save.disabled).toBe(true);
    expect(choose.disabled).toBe(true);
    expect(pastePicture.disabled).toBe(true);
    await act(async () => photo.resolve(copiedPhoto()));
    expect(picture()).toBe("blob:pasted");
    expect((await savedForm()).get("photo")).toBeInstanceOf(File);
  } else {
    expect(alert()).toBe(en.lists.feedback["no-pasted-photo"]);
  }
  expect(save.disabled).toBe(false);
  expect(choose.disabled).toBe(false);
  expect(pastePicture.disabled).toBe(false);
});

it.each(["prepared", "invalid"] as const)("keeps saving disabled until a pasted photo is %s", async (result) => {
  const decoding = Promise.withResolvers<void>();
  vi.stubGlobal("Image", class {
    src = "";
    naturalWidth = 1600;
    naturalHeight = 1200;
    decode = () => decoding.promise;
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({drawImage: vi.fn()} as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => callback(new Blob([png], {type: "image/jpeg"})));
  clipboardHolds({types: ["image/png"], data: {"image/png": new Blob([new Uint8Array(3_000_001)], {type: "image/png"})}});
  await render(<ItemForm ownerId={ownerId} kind="link" />);
  await act(async () => button(en.lists.pastePhoto).click());
  expect(button(en.lists.saveItem).disabled).toBe(true);
  expect(container.querySelector<HTMLInputElement>('input[type="file"]')!.disabled).toBe(true);
  expect(button(en.lists.pastePhoto).disabled).toBe(true);
  await act(async () => {
    if (result === "prepared") decoding.resolve();
    else decoding.reject(new Error("Could not decode photo"));
  });
  expect(button(en.lists.saveItem).disabled).toBe(false);
  expect(container.querySelector<HTMLInputElement>('input[type="file"]')!.disabled).toBe(false);
  expect(button(en.lists.pastePhoto).disabled).toBe(false);
  expect(picture()).toBe(result === "prepared" ? "blob:pasted" : undefined);
  expect(alert()).toBe(result === "invalid" ? en.lists.feedback["invalid-photo"] : undefined);
});

it.each(["picture", "empty", "denied"] as const)("ignores a stale %s clipboard read after a newer photo choice", async (result) => {
  const read = clipboardHolds();
  const clipboard = Promise.withResolvers<Awaited<ReturnType<typeof read>>>();
  read.mockReturnValueOnce(clipboard.promise);
  vi.mocked(URL.createObjectURL).mockImplementation((file) => `blob:${(file as File).name}`);
  await render(<ItemForm ownerId={ownerId} kind="link" initial={{
    id: randomUUID(), title: "Scarf", note: null, price: null, url: "https://shop.example.com/scarf",
  }} />);
  await act(async () => button(en.lists.pastePhoto).click());
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const newer = new File([png], "newer.png", {type: "image/png"});
  Object.defineProperty(input, "files", {value: [newer]});
  await act(async () => input.dispatchEvent(new Event("change", {bubbles: true})));
  expect(picture()).toBe("blob:newer.png");
  await act(async () => {
    if (result === "denied") clipboard.reject(new DOMException("", "NotAllowedError"));
    else clipboard.resolve(result === "picture" ? [{types: ["image/png"], getType: async () => copiedPhoto()}] : []);
  });
  expect(picture()).toBe("blob:newer.png");
  expect(alert()).toBeUndefined();
  expect(button(en.lists.saveItem).disabled).toBe(false);
  expect(URL.createObjectURL).toHaveBeenCalledOnce();
  const photo = (await savedForm()).get("photo") as File;
  expect(photo.name).toBe("newer.png");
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

it.each([false, true])("fills and saves the pasted link text when the clipboard includes an image: %s", async (withImage) => {
  const read = clipboardHolds({types: ["image/png"], data: {"image/png": copiedPhoto()}});
  vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({})));
  await render(<ItemForm ownerId={ownerId} kind="link" />);
  const field = container.querySelector<HTMLTextAreaElement>('textarea[name="link"]')!;
  const text = "Scarf https://shop.example.com/scarf";
  const event = await paste(field, {text, files: withImage ? [copiedPhoto()] : []});
  expect(event.defaultPrevented).toBe(true);
  expect(field.value).toBe(text);
  expect(picture()).toBeUndefined();
  expect(read).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledWith(`/en/lists/${ownerId}/link-preview`, expect.objectContaining({
    method: "POST", body: JSON.stringify({link: text}),
  }));
  expect((await savedForm()).get("link")).toBe(text);
});

it.each(["title", "note"])("leaves text pasted into the %s field to the browser even alongside an image", async (name) => {
  const read = clipboardHolds({types: ["image/png"], data: {"image/png": copiedPhoto()}});
  await render(<ItemForm ownerId={ownerId} kind="link" />);
  const field = container.querySelector(`[name="${name}"]`)!;
  const event = await paste(field, {text: "Forest green", files: [copiedPhoto()]});
  expect(event.defaultPrevented).toBe(false);
  expect(picture()).toBeUndefined();
  expect(read).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it("asks for a name only while the item's link has given none", async () => {
  const card = (store: string, title: string | null) => ({card: {url: `https://${store.toLowerCase()}.com/p/1`, title, price: null, store, icon: "link"}});
  await render(<ItemForm ownerId={ownerId} kind="link" initial={{
    id: randomUUID(), title: "Amazon", note: null, price: null, url: "https://www.amazon.com/dp/B0CHWRXH8B", store: "Amazon", unnamed: true,
  }} />);
  const field = container.querySelector<HTMLTextAreaElement>('textarea[name="link"]')!;
  const name = container.querySelector<HTMLInputElement>('input[name="title"]')!;
  const hint = (store: string) => en.lists.nameHint.replace("{store}", store);
  expect(name.value).toBe("");
  expect(container.textContent).toContain(hint("Amazon"));

  vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(card("Target", "Desk lamp"))));
  await paste(field, {text: "https://target.com/p/1"});
  expect(name.value).toBe("Desk lamp");
  expect(container.textContent).not.toContain(hint("Target"));

  vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(card("Walmart", null))));
  await paste(field, {text: "https://walmart.com/p/1"});
  expect(container.textContent).toContain(hint("Walmart"));
});

it.each([
  {title: null, price: "24.00", message: en.lists.noPicture},
  {title: "Desk lamp", price: null, message: en.lists.noPicture},
  {title: null, price: null, message: en.lists.noDetails},
])("says only what a preview without a picture left out (name $title, price $price)", async ({title, price, message}) => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({
    card: {url: "https://www.amazon.com/dp/B0CHWRXH8B", title, price, store: "Amazon", icon: "amazon"},
  })));
  await render(<ItemForm ownerId={ownerId} kind="link" />);
  await paste(container.querySelector('textarea[name="link"]')!, {text: "https://www.amazon.com/dp/B0CHWRXH8B"});
  const card = container.querySelector(`section[aria-label="${en.lists.previewTitle}"]`)!;
  expect(card.textContent).toContain(message.replace("{store}", "Amazon"));
});
