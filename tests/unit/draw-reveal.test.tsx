// @vitest-environment jsdom
import {act, StrictMode, useLayoutEffect, type ReactNode} from "react";
import {createRoot, type Root} from "react-dom/client";
import {NextIntlClientProvider} from "next-intl";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import en from "../../messages/en.json";
import es from "../../messages/es.json";
import type {OpenedPerson} from "../../src/app/[locale]/exchanges/person-list";

const {reveal, readPersonList, memberAction} = vi.hoisted(() => ({reveal: vi.fn(), readPersonList: vi.fn(), memberAction: vi.fn()}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({href, children, className}: {href: string; children: ReactNode; className?: string}) =>
    <a href={href} className={className}>{children}</a>,
  useRouter: () => ({replace: vi.fn(), push: vi.fn(), back: vi.fn()}),
}));
vi.mock("next/navigation", async (importOriginal) => ({...await importOriginal<typeof import("next/navigation")>(), useRouter: () => ({replace: vi.fn(), push: vi.fn(), back: vi.fn()})}));
vi.mock("../../src/app/[locale]/exchanges/actions", () => ({reveal, readPersonList, memberAction}));

const {MemberPerson} = await import("../../src/app/[locale]/exchanges/person");

let container: HTMLDivElement;
let root: Root;
const firstAlexId = "00000000-0000-4000-8000-000000000001";
const secondAlexId = "00000000-0000-4000-8000-000000000002";
const context = {id: "00000000-0000-4000-8000-000000000009", subject: firstAlexId, version: 1};
const scarf = {id: "scarf", title: "Blue scarf", store: null, price: null, photo: null, note: null};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // reduced motion: the gift opens at once, with no animation to wait for
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("reduce"), media: query, addEventListener: () => {}, removeEventListener: () => {},
  }));
  Element.prototype.animate ??= function animate() {
    return {cancel: () => {}, finished: Promise.resolve(), onfinish: null} as unknown as Animation;
  };
  Element.prototype.getAnimations ??= () => [];
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  HTMLDialogElement.prototype.close ??= function () { this.open = false; };
  reveal.mockReset();
  readPersonList.mockReset().mockResolvedValue(undefined);
  memberAction.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function page(locale: "en" | "es", seen: boolean, practice = false,
  opened: OpenedPerson | null = seen && !practice ? {id: secondAlexId, name: "Alex", list: {items: [scarf], sizes: "Tops L", about: []}, nudged: false} : null) {
  return (
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : es} timeZone="UTC">
      <MemberPerson context={practice ? {...context, practice: true} : context} seen={seen} opened={opened} canReport={false} canAsk={seen}
        budget={50} outgoing={[]} incoming={[]} back="/" backLabel="Home" answerHref="?answer=1" />
    </NextIntlClientProvider>
  );
}

function button(name: string) {
  return [...container.querySelectorAll("button")].find((element) => element.textContent?.trim() === name)!;
}

it.each(["en", "es"] as const)("opens the revealed Alex and links to the exact assigned wishlist in %s", async (locale) => {
  await act(async () => root.render(page(locale, true)));
  expect(reveal).not.toHaveBeenCalled();
  const link = container.querySelector<HTMLAnchorElement>('a[href^="/lists/"]')!;
  expect(link.getAttribute("href")).toBe(`/lists/${secondAlexId}`);
  expect(link.getAttribute("href")).not.toBe(`/lists/${firstAlexId}`);
  expect(link.textContent).toBe(locale === "en" ? "Open Alex's wishlist" : "Ver la lista de Alex");
  expect(container.querySelector("h1")?.textContent).toContain("Alex");
  expect(container.textContent).toContain("Tops L");
});

it("waits for the name while the gift unravels, then shows your person's page", async () => {
  let resolve: (value: unknown) => void = () => {};
  reveal.mockReturnValue(new Promise((done) => { resolve = done; }));
  await act(async () => root.render(page("en", false)));
  await act(async () => button("Or tap here to open it").click());
  expect(reveal).toHaveBeenCalledOnce();
  expect(button("See Alex’s page")).toBeUndefined();
  await act(async () => resolve({personName: "Alex", personId: secondAlexId, list: {items: [scarf], sizes: null, about: []}}));
  await act(async () => button("See Alex’s page").click());
  expect(container.querySelector("h1")?.textContent).toContain("Alex");
  expect(container.querySelector('a[href^="/lists/"]')?.getAttribute("href")).toBe(`/lists/${secondAlexId}`);
});

it("keeps an active reveal when a refresh supplies the opened person", async () => {
  let resolve: (value: unknown) => void = () => {};
  reveal.mockReturnValue(new Promise((done) => { resolve = done; }));
  await act(async () => root.render(page("en", false)));
  await act(async () => button(en.draw.person.revealTap).click());
  await act(async () => root.render(page("en", true)));
  expect(container.querySelector("[data-reveal]")).not.toBeNull();
  expect(container.querySelector("[data-person-header]")).toBeNull();
  expect(button("See Alex’s page")).toBeUndefined();
  expect(reveal).toHaveBeenCalledOnce();
  await act(async () => resolve({personName: "Alex", personId: secondAlexId, list: {items: [scarf], sizes: null, about: []}}));
  expect(container.querySelector("[data-person-header]")).toBeNull();
  await act(async () => button("See Alex’s page").click());
  expect(container.querySelector("h1")?.textContent).toContain("Alex");
  expect(container.textContent).toContain("Tops L");
  expect(readPersonList).not.toHaveBeenCalled();
});

it("keeps synthetic practice reveals inside practice", async () => {
  reveal.mockResolvedValue({personName: "Alex", personId: secondAlexId});
  await act(async () => root.render(page("en", true, true)));
  await act(async () => button("Open your person").click());
  expect(container.querySelector("h1")?.textContent).toContain("Alex");
  expect(container.querySelector('a[href^="/lists/"]')).toBeNull();
  expect(readPersonList).not.toHaveBeenCalled();
});

it.each([false, true])("recovers a reveal after a transport rejection (seen: %s)", async (seen) => {
  reveal.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({personName: "Alex", personId: secondAlexId,
    list: {items: [scarf], sizes: null, about: []}});
  await act(async () => root.render(page("en", seen, false, null)));
  await act(async () => button(seen ? en.draw.reveal : en.draw.person.revealTap).click());
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(en.draw.errors.unavailable);
  expect(container.querySelector('a[href^="/lists/"]')).toBeNull();
  if (!seen) await act(async () => button(en.draw.person.tryAgain).click());
  await act(async () => button(seen ? en.draw.reveal : en.draw.person.revealTap).click());
  if (!seen) await act(async () => button(en.draw.person.seePage.replace("{name}", "Alex")).click());
  expect(reveal).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.querySelector('a[href^="/lists/"]')?.getAttribute("href")).toBe(`/lists/${secondAlexId}`);
});

it("sends asking in a real exchange to the family's questions, with the person picked", async () => {
  await act(async () => root.render(page("en", true)));
  const ask = [...container.querySelectorAll("a")].find((element) => element.textContent?.includes("Ask Alex"));
  expect(ask?.getAttribute("href")).toBe(`/lists/questions?ask=${secondAlexId}`);
  expect(container.textContent).toContain(en.questions.anonymous);
  expect(container.querySelector("dialog")).toBeNull();
});

it("keeps Ask open when reopened after a successful question", async () => {
  const animations: Array<{onfinish: (() => void) | null}> = [];
  vi.spyOn(Element.prototype, "animate").mockImplementation(() => {
    const animation = {cancel() {}, onfinish: null};
    animations.push(animation);
    return animation as unknown as Animation;
  });
  memberAction.mockResolvedValue({feedback: "Question sent"});
  // asking your person privately is practice only now
  await act(async () => root.render(page("en", true, true,
    {id: secondAlexId, name: "Alex", list: {items: [scarf], sizes: "Tops L", about: []}, nudged: false})));
  const ask = [...container.querySelectorAll("button")].find((element) => element.textContent?.includes("Ask Alex"))!;
  await act(async () => ask.click());
  await act(async () => button(en.draw.person.suggestions.size).click());
  const form = container.querySelector("dialog form")!;
  await act(async () => form.dispatchEvent(new Event("submit", {bubbles: true, cancelable: true})));
  expect(memberAction).toHaveBeenCalledOnce();
  await act(async () => animations.splice(0).forEach((animation) => animation.onfinish?.()));
  expect(container.querySelector("dialog")?.open).toBe(false);
  await act(async () => ask.click());
  await act(async () => animations.splice(0).forEach((animation) => animation.onfinish?.()));
  expect(container.querySelector("dialog")?.open).toBe(true);
  expect(container.querySelector<HTMLTextAreaElement>("dialog textarea")?.value).toBe("");
  expect(memberAction).toHaveBeenCalledOnce();
});

it("sends a tapped question idea as the idea, and edited words as written", async () => {
  memberAction.mockResolvedValue({});
  await act(async () => root.render(page("es", true, true,
    {id: secondAlexId, name: "Elena", list: {items: [scarf], sizes: null, about: []}, nudged: false})));
  const ask = [...container.querySelectorAll("button")].find((element) => element.textContent?.includes("Hazle una pregunta a Elena"))!;
  await act(async () => ask.click());
  expect(container.querySelector("dialog")?.textContent).toContain(es.draw.person.askLanguageNote);
  const chip = () => button(es.draw.person.suggestions.size);
  const textarea = () => container.querySelector<HTMLTextAreaElement>("dialog textarea")!;
  const submit = async () => {
    const form = container.querySelector("dialog form")!;
    await act(async () => form.dispatchEvent(new Event("submit", {bubbles: true, cancelable: true})));
    return memberAction.mock.lastCall![3] as FormData;
  };

  await act(async () => chip().click());
  expect(chip().getAttribute("aria-pressed")).toBe("true");
  expect(textarea().value).toBe(es.draw.person.suggestionText.size);
  let sent = await submit();
  expect(sent.get("suggestion")).toBe("size");
  expect(sent.get("text")).toBe(es.draw.person.suggestionText.size);

  await act(async () => chip().click());
  expect(chip().getAttribute("aria-pressed")).toBe("false");
  expect(textarea().value).toBe(es.draw.person.suggestionText.size);
  sent = await submit();
  expect(sent.get("suggestion")).toBe("size");
  expect(sent.get("text")).toBe(es.draw.person.suggestionText.size);

  await act(async () => chip().click());
  expect(chip().getAttribute("aria-pressed")).toBe("true");
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(textarea(), "¿Qué talla de suéter usas?");
    textarea().dispatchEvent(new Event("input", {bubbles: true}));
  });
  expect(chip().getAttribute("aria-pressed")).toBe("false");
  sent = await submit();
  expect(sent.get("suggestion")).toBe("");
  expect(sent.get("text")).toBe("¿Qué talla de suéter usas?");

  for (const key of ["size", "color", "have"] as const) {
    await act(async () => {
      setValue.call(textarea(), es.draw.person.suggestionText[key]);
      textarea().dispatchEvent(new Event("input", {bubbles: true}));
    });
    for (const other of ["size", "color", "have"] as const) {
      expect(button(es.draw.person.suggestions[other]).getAttribute("aria-pressed")).toBe(String(other === key));
    }
    sent = await submit();
    expect(sent.get("suggestion")).toBe(key);
    expect(sent.get("text")).toBe(es.draw.person.suggestionText[key]);
  }
});

it("announces the name that arrives during the normal-motion tap animation", async () => {
  vi.stubGlobal("matchMedia", () => ({matches: false, addEventListener() {}, removeEventListener() {}}));
  const frames = new Map<number, FrameRequestCallback>();
  let frame = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.set(++frame, callback); return frame; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  let resolve: (value: unknown) => void = () => {};
  reveal.mockReturnValue(new Promise((done) => { resolve = done; }));
  await act(async () => root.render(page("en", false)));
  await act(async () => button("Or tap here to open it").click());
  await act(async () => resolve({personName: "Alex", personId: secondAlexId}));
  const start = performance.now();
  for (const elapsed of [1200, 2400, 10000]) {
    const pending = [...frames.values()];
    frames.clear();
    await act(async () => pending.forEach((callback) => callback(start + elapsed)));
  }
  expect(container.querySelector('[data-reveal="revealed"]')).not.toBeNull();
  expect(container.querySelector('[aria-live="assertive"]')?.textContent).toBe("You’re giving to Alex");
});

it("keeps an early keyboard hold advancing through effect replay", async () => {
  vi.stubGlobal("matchMedia", () => ({matches: false, addEventListener() {}, removeEventListener() {}}));
  const frames = new Map<number, FrameRequestCallback>();
  let frame = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.set(++frame, callback); return frame; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  // the name never comes while the gift unravels; the reveal ends with the test, so no later move waits on it
  let finish: (value: unknown) => void = () => {};
  reveal.mockReturnValue(new Promise((done) => { finish = done; }));
  function EarlyHold() {
    useLayoutEffect(() => {
      container.querySelector('button[aria-label]')!.dispatchEvent(new KeyboardEvent("keydown", {key: " ", bubbles: true}));
    }, []);
    return page("en", false);
  }
  await act(async () => root.render(<StrictMode><EarlyHold /></StrictMode>));
  for (const time of [16, 600]) {
    const pending = [...frames.values()];
    frames.clear();
    await act(async () => pending.forEach((callback) => callback(time)));
  }
  expect(Number(container.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow"))).toBeGreaterThan(15);
  await act(async () => root.render(null));
  expect(frames.size).toBe(0);
  await act(async () => finish({error: "unavailable"}));
});

it("turns the whole reveal screen pine once opened, with nothing under the gift", async () => {
  reveal.mockResolvedValue({personName: "Alex", personId: secondAlexId, list: {items: [], sizes: null, about: []}});
  await act(async () => root.render(page("en", false)));
  expect(container.querySelector("main")?.getAttribute("data-ground")).toBe("red");
  await act(async () => button("Or tap here to open it").click());
  // reduced motion: the pine is there at once
  await act(async () => new Promise((done) => setTimeout(done, 0)));
  expect(container.querySelector("main")?.getAttribute("data-ground")).toBe("pine");
  await act(async () => button("See Alex’s page").click());
  expect(container.querySelector("main")?.getAttribute("data-ground")).toBe("pine");
  // an empty list says so once, and offers no wishlist to open
  expect(container.textContent).not.toContain("Nothing yet");
  expect(container.querySelector('a[href^="/lists/"]')).toBeNull();
  expect(container.textContent).toContain(en.draw.person.emptyTitle.replace("{name}", "Alex"));
});

it("shows a list's count, its things and the wishlist link together", async () => {
  await act(async () => root.render(page("en", true, false, {id: secondAlexId, name: "Alex", list: {items: [scarf], sizes: "Tops M",
    about: [{field: "likes", value: "Birds"}, {field: "colors", value: "Green"}]}, nudged: false})));
  expect(container.querySelector("#person-list")?.closest("div")?.textContent).toContain("1 thing");
  expect(container.textContent).toContain("Blue scarf");
  expect(container.querySelector('a[href^="/lists/"]')?.textContent).toBe("Open Alex's wishlist");
  const about = container.querySelector("[data-person-about]")!.textContent;
  for (const text of ["Tops M", en.lists.aboutField.likes, "Birds", en.lists.aboutField.colors, "Green"]) expect(about).toContain(text);
});
