import {afterEach, expect, it, vi} from "vitest";
import {
  detectLanguage, fakeTranslate, looksUsable, rewrite, tidy, TranslationUnavailable, type Translator,
} from "../../src/server/lists/translate";

vi.mock("server-only", () => ({}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("tells the typed language by its words and marks, and lets the reader's setting break a tie", () => {
  expect(detectLanguage("do you like dark chocolate or milk choc better??", "es")).toBe("en");
  expect(detectLanguage("¿te gusta más el chocolate negro?", "en")).toBe("es");
  expect(detectLanguage("Oscuro, siempre. Nada con nueces.", "en")).toBe("es");
  expect(detectLanguage("Medium in tops, 8 in shoes.", "es")).toBe("en");
  expect(detectLanguage("8", "es")).toBe("es");
  expect(detectLanguage("8", "en")).toBe("en");
});

it("evens out what the model returns, so punctuation and capitals give nobody away", () => {
  expect(tidy("te gusta más el chocolate negro,", "es", "question")).toBe("¿Te gusta más el chocolate negro?");
  expect(tidy("  do you like  tea???", "en", "question")).toBe("Do you like tea?");
  expect(tidy("\"coffee, black.\"", "en", "answer")).toBe("Coffee, black.");
});

it("refuses output that repeats itself or runs far longer than what was typed", () => {
  expect(looksUsable("What size do you wear?", "¿Qué talla llevas?")).toBe(true);
  expect(looksUsable("What size do you wear?", "la la la la")).toBe(false);
  expect(looksUsable("Do you have a favorite color?", "x".repeat(200))).toBe(false);
  expect(looksUsable("Hi", "")).toBe(false);
});

it("stores both versions from the model and never the typed words, whichever language they were typed in", async () => {
  const calls: Array<[string, string, string]> = [];
  const translator: Translator = async (text, from, to) => {
    calls.push([text, from, to]);
    return fakeTranslate(text, from, to);
  };
  const typed = "do you like dark chocolate or milk choc better??";
  const english = await rewrite(typed, "en", "question", {translator});
  expect(english).toEqual({es: "¿Te gusta más el chocolate oscuro o el de leche?", en: "Do you like dark or milk chocolate better?"});
  expect(Object.values(english)).not.toContain(typed);
  // across into the other language, then back for its own: the English one is the model's, not the asker's
  expect(calls).toEqual([[typed, "en", "es"], ["¿Te gusta más el chocolate oscuro o el de leche?", "es", "en"]]);

  const spanish = await rewrite("¿Café o té por la mañana?", "en", "question", {translator: fakeTranslate});
  expect(spanish).toEqual({en: "Coffee or tea in the morning?", es: "¿Café o té por la mañana?"});
});

it("gives up rather than storing anything when the model fails, stalls or returns nonsense", async () => {
  await expect(rewrite("FAIL-TRANSLATION please", "en", "question", {translator: fakeTranslate}))
    .rejects.toEqual(new TranslationUnavailable("failed"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(rewrite("What size?", "en", "question", {translator: () => new Promise(() => {}), timeout: 20}))
    .rejects.toEqual(new TranslationUnavailable("timeout"));
  await expect(rewrite("What size do you wear these days?", "en", "question", {translator: async () => "talla talla talla talla"}))
    .rejects.toEqual(new TranslationUnavailable("unusable"));
});

it.each(["nigga", "nigger", "NIGGAS", "NIGGERS"])("rejects the model's corrupted coffee translation (%s) before a return pass", async (word) => {
  const translator = vi.fn<Translator>().mockResolvedValue(`Coffee, ${word}.`);
  await expect(rewrite("Café, negro.", "es", "answer", {translator}))
    .rejects.toEqual(new TranslationUnavailable("unusable"));
  expect(translator).toHaveBeenCalledTimes(1);
});

it("also rejects a corrupted return pass while allowing the Spanish color word", async () => {
  const translator = vi.fn<Translator>().mockResolvedValueOnce("Café negro.").mockResolvedValueOnce("Coffee, nigga.");
  await expect(rewrite("Black coffee.", "en", "answer", {translator}))
    .rejects.toEqual(new TranslationUnavailable("unusable"));
  expect(translator).toHaveBeenCalledTimes(2);
  await expect(rewrite("Café, negro.", "es", "answer", {translator: fakeTranslate}))
    .resolves.toEqual({en: "Coffee, black", es: "Café, negro"});
});

// Development-only regression: download the pinned models and opt in with E2E_REAL_TRANSLATION=1.
it.skipIf(process.env.E2E_REAL_TRANSLATION !== "1")("rejects the pinned model's corrupted black-coffee answer", async () => {
  await expect(rewrite("Café, negro.", "es", "answer"))
    .rejects.toEqual(new TranslationUnavailable("unusable"));
}, 30_000);

it("never uses the stand-in translator on a deployment", async () => {
  vi.stubEnv("FGE_TRANSLATION", "fake");
  expect(await rewrite("Coffee or tea in the morning?", "en", "question")).toEqual({
    es: "¿Café o té por la mañana?", en: "Coffee or tea in the morning?",
  });
  vi.stubEnv("VERCEL", "1");
  await expect(rewrite("Coffee or tea in the morning?", "en", "question")).rejects.toBeInstanceOf(TranslationUnavailable);
});
