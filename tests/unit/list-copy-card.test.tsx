// @vitest-environment jsdom
import {act, type ReactNode} from "react";
import {createRoot, type Root} from "react-dom/client";
import {NextIntlClientProvider} from "next-intl";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import en from "../../messages/en.json";
import es from "../../messages/es.json";
import {ClaimItem} from "../../src/app/[locale]/lists/[personId]/claim-item";
import {CopyForm} from "../../src/app/[locale]/lists/[personId]/items/[itemId]/copy/copy-form";
import {copyItem, undoCopyItem} from "../../src/app/[locale]/lists/actions";
import {CopyFlashToast} from "../../src/app/[locale]/lists/controls";
import type {ListItemView} from "../../src/app/[locale]/lists/item-view";
import {dismissToast, ToastHost} from "../../src/components/ui/toast";

vi.mock("../../src/app/[locale]/lists/actions", () => ({
  claimCommand: vi.fn(), copyItem: vi.fn(), undoCopyItem: vi.fn(), saveItem: vi.fn(),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({refresh: vi.fn()}),
  Link: ({href, children, ...rest}: {href: string; children: ReactNode}) => <a href={href} {...rest}>{children}</a>,
}));

const ownerId = "hazel";
const thing: ListItemView = {
  id: "teapot", kind: "link", title: "Red enamel teapot", note: "Any red one is perfect.", price: "32.00",
  store: "gift.example.com", url: "https://gift.example.com/teapot", photo: "/en/lists/photo/teapot/photo?v=1",
};
const me = {id: "clover", name: null};
const helpingPip = {id: "pip", name: "Pip"};
let container: HTMLDivElement;
let root: Root;

async function render(node: ReactNode, messages: typeof en = en, locale: "en" | "es" = "en") {
  await act(async () => root.render(<NextIntlClientProvider locale={locale} messages={messages} timeZone="America/Chicago">
    {node}
    <ToastHost undoLabel={messages.ui.undo} />
  </NextIntlClientProvider>));
}
const links = () => [...container.querySelectorAll<HTMLAnchorElement>("article a")].filter((link) => link.checkVisibility?.() !== false);
const copyLink = () => container.querySelector<HTMLAnchorElement>("[data-copy=add]");

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.matchMedia = vi.fn().mockReturnValue({matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn()});
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  dismissToast();
  vi.unstubAllGlobals();
});

it.each([
  ["open to claim", {}, true],
  ["someone is getting it", {claim: "someone" as const}, true],
  ["you are getting it", {claim: "mine" as const}, true],
  ["claims hidden while helping", {}, false],
])("offers Add to my list too on a card that is %s", async (_state, extra, canClaim) => {
  await render(<ClaimItem actingAs="clover" ownerId={ownerId} item={{...thing, ...extra}} canClaim={canClaim} addsTo={me} />);
  const add = [...container.querySelectorAll<HTMLAnchorElement>("[data-copy=add]")];
  expect(add.length).toBeGreaterThan(0);
  for (const link of add) {
    expect(link.getAttribute("href")).toBe("/lists/hazel/items/teapot/copy");
    expect(link.textContent).toBe(en.lists.copy.add);
  }
  expect(container.querySelector("[data-copy=on-list]")).toBeNull();
});

it("says it is on your list too, with the way to it, once you have it", async () => {
  await render(<ClaimItem actingAs="clover" ownerId={ownerId} item={{...thing, onMyList: true}} canClaim addsTo={me} />);
  expect(copyLink()).toBeNull();
  const line = container.querySelector("[data-copy=on-list]")!;
  expect(line.textContent).toBe(en.lists.copy.onList + en.lists.copy.seeIt);
  expect(line.querySelector("a")?.getAttribute("href")).toBe("/lists/clover");
  expect(links().some((link) => link.textContent === en.lists.copy.seeIt)).toBe(true);
});

it("names the helped person, in Spanish too", async () => {
  await render(<ClaimItem actingAs="pip" ownerId={ownerId} item={thing} canClaim addsTo={helpingPip} />, es, "es");
  expect(copyLink()?.textContent).toBe("Agregar a la lista de Pip también");
  await render(<ClaimItem actingAs="pip" ownerId={ownerId} item={{...thing, onMyList: true}} canClaim addsTo={helpingPip} />, es, "es");
  const line = container.querySelector("[data-copy=on-list]")!;
  expect(line.textContent).toContain("También está en la lista de Pip");
  expect(line.querySelector("a")?.getAttribute("href")).toBe("/lists/pip");
});

it("fills the form from their thing, note included, and sends what you changed", async () => {
  vi.mocked(copyItem).mockResolvedValue({});
  await render(<CopyForm actingAs="clover" itemId="teapot" submitLabel={en.lists.copy.title} initial={{
    kind: "link", title: thing.title, note: thing.note, price: thing.price, url: thing.url, store: thing.store, photo: thing.photo,
  }} />);
  const field = (name: string) => container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name=${name}]`)!;
  expect(field("title").value).toBe("Red enamel teapot");
  expect(field("price").value).toBe("32.00");
  expect(field("note").value).toBe("Any red one is perfect.");
  expect(container.querySelector("img")?.getAttribute("src")).toBe(thing.photo);
  expect(container.querySelector<HTMLAnchorElement>("a[target=_blank]")?.textContent).toBe("See it at gift.example.com");
  expect(container.querySelector("button[type=submit]")?.textContent).toBe(en.lists.copy.title);
  // There is no Product link field: the store link comes across as it is.
  expect(field("link")).toBeNull();
  const note = field("note") as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(note, "Any red one. Mine in green!");
    note.dispatchEvent(new Event("input", {bubbles: true}));
  });
  await act(async () => container.querySelector<HTMLButtonElement>("button[type=submit]")!.click());
  expect(copyItem).toHaveBeenCalledOnce();
  const [actingAs, itemId, , sent] = vi.mocked(copyItem).mock.calls[0];
  expect([actingAs, itemId]).toEqual(["clover", "teapot"]);
  expect(Object.fromEntries([...(sent as FormData).entries()].filter(([name]) => name !== "photo"))).toEqual({
    title: "Red enamel teapot", price: "32.00", note: "Any red one. Mine in green!",
  });
});

it("asks a store-name-only thing's name above an empty Name field", async () => {
  await render(<CopyForm actingAs="clover" itemId="slippers" submitLabel={en.lists.copy.title} initial={{
    kind: "link", title: "", note: null, price: null, url: "https://gift.example.com/s", store: "Amazon", unnamed: true,
  }} />);
  const title = container.querySelector<HTMLInputElement>("[name=title]")!;
  expect(title.value).toBe("");
  expect(title.required).toBe(false);
  expect(document.getElementById(title.getAttribute("aria-describedby")!)?.textContent).toBe("Amazon didn’t share its name. What is it?");
});

it("toasts where it went, and Undo takes the new copy off", async () => {
  vi.mocked(undoCopyItem).mockResolvedValue({status: "saved"});
  window.history.replaceState(null, "", "/en/lists/hazel?done=copied&copy=new-copy");
  await render(<CopyFlashToast done="copied" copy="new-copy" items={[{id: "teapot", myCopyId: "new-copy"}]} addsTo={me} />);
  const toast = container.querySelector(".fge-toast")!;
  expect(toast.textContent).toContain(en.lists.added);
  expect(window.location.search).toBe("");
  await act(async () => [...toast.querySelectorAll("button")].find((button) => button.textContent === en.ui.undo)!.click());
  expect(undoCopyItem).toHaveBeenCalledExactlyOnceWith("clover", "new-copy", "teapot");
});

it.each([
  {items: [{id: "teapot"}]},
  {items: [{id: "teapot", myCopyId: "real-copy"}]},
  {items: []},
])("does not offer a toast or Undo for an unrelated URL item (%j)", async ({items}) => {
  window.history.replaceState(null, "", "/en/lists/hazel?done=copied&copy=victim-item");
  await render(<CopyFlashToast done="copied" copy="victim-item" items={items} addsTo={me} />);
  expect(container.querySelector('.fge-toast[data-show="true"]')).toBeNull();
  expect(undoCopyItem).not.toHaveBeenCalled();
});

it("carries the Your person destination through the checked form", async () => {
  vi.mocked(copyItem).mockResolvedValue({});
  await render(<CopyForm actingAs="clover" itemId="teapot" exchangeId="exchange" submitLabel={en.lists.copy.title} initial={{
    kind: "link", title: thing.title, note: thing.note, price: thing.price, url: thing.url, store: thing.store,
  }} />);
  await act(async () => container.querySelector<HTMLButtonElement>("button[type=submit]")!.click());
  expect((vi.mocked(copyItem).mock.calls[0][3] as FormData).get("exchangeId")).toBe("exchange");
});
