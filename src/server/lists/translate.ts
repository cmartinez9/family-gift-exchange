import "server-only";

export type QuestionLanguage = "en" | "es";
export type Bilingual = Record<QuestionLanguage, string>;
export type TextKind = "question" | "answer";
/** One pass of a translation model from one language to the other. */
export type Translator = (text: string, from: QuestionLanguage, to: QuestionLanguage) => Promise<string>;

/** The words could not be rewritten into both languages; nothing that depends on them is stored. */
export class TranslationUnavailable extends Error {
  constructor(readonly reason: "failed" | "timeout" | "unusable") {
    super(reason);
  }
}

const other = (language: QuestionLanguage): QuestionLanguage => language === "en" ? "es" : "en";

// Words that are common in one language and rare in the other. Accents and ¿¡ count more.
const spanishWords = new Set(("que qué de del la el los las un una unos unas es eres son está estás te tu tú tus por para con "
  + "más mas cómo como cuál cual cuáles cuánto cuanto dónde donde gusta gustan gustaría tienes quieres prefieres usas llevas "
  + "y o pero muy algo nada siempre nunca también hay lo le les se su sus mi mis al en sí favorito favorita talla color "
  + "libro regalo café té leche chocolate oscuro negro mañana noche bien gracias").split(" "));
const englishWords = new Set(("the you your yours do does did what which who is are was were be like likes love have has "
  + "want would could should will can a an of to in on for with or and but any some how it this that these those my me "
  + "size favorite favourite color colour book gift coffee tea milk dark morning night yes always never thanks please").split(" "));

/** The language the words were typed in, by their letters and common words; `hint`, the asker's setting, breaks a tie. */
export function detectLanguage(text: string, hint: QuestionLanguage): QuestionLanguage {
  const lower = text.toLowerCase();
  let spanish = Math.min(3, (lower.match(/[ñ¿¡]/g) ?? []).length) * 2 + Math.min(3, (lower.match(/[áéíóúü]/g) ?? []).length);
  let english = (lower.match(/\b\w+'(s|t|re|ve|ll|d|m)\b/g) ?? []).length * 2;
  for (const word of lower.normalize("NFC").match(/[\p{L}']+/gu) ?? []) {
    if (spanishWords.has(word)) spanish += 1;
    if (englishWords.has(word)) english += 1;
  }
  if (spanish === english) return hint;
  return spanish > english ? "es" : "en";
}

/** Even out what a model returns: spacing, a capital to start, and a question that reads as one in either language. */
export function tidy(text: string, language: QuestionLanguage, kind: TextKind) {
  let result = text.replace(/\s+/g, " ").trim().replace(/^["“”«»]+|["“”«»]+$/g, "").trim();
  if (kind === "question") {
    result = result.replace(/[\s.,;:!…]+$/u, "");
    if (!result.endsWith("?")) result += "?";
    result = result.replace(/\?{2,}$/, "?");
    if (language === "es" && !result.includes("¿")) result = `¿${result}`;
  }
  const first = result.search(/\p{L}/u);
  if (first >= 0) result = result.slice(0, first) + result[first].toLocaleUpperCase(language) + result.slice(first + 1);
  return result;
}

/** A model that loses its way repeats itself or returns far more or far less than it was given. */
export function looksUsable(source: string, output: string) {
  const words = output.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
  if (!words.length || output.length > 600) return false;
  let run = 1;
  for (let index = 1; index < words.length; index++) {
    run = words[index] === words[index - 1] ? run + 1 : 1;
    if (run >= 4) return false;
  }
  const ratio = output.length / Math.max(1, source.length);
  return source.length < 24 || (ratio > 0.3 && ratio < 3.5);
}

function withTimeout<T>(work: Promise<T>, milliseconds: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TranslationUnavailable("timeout")), milliseconds);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Rewrites typed words into English and Spanish so that neither version is the typed text: it is translated into
 * the other language, and that translation is translated back for its own. Whatever language it was typed in,
 * both versions come out of the model, so the language does not show. The typed words are not returned.
 */
export async function rewrite(
  text: string, hint: QuestionLanguage, kind: TextKind,
  {translator, timeout = 25_000}: {translator?: Translator; timeout?: number} = {},
): Promise<Bilingual> {
  const source = detectLanguage(text, hint);
  const target = other(source);
  const work = (async () => {
    const translate = translator ?? await defaultTranslator();
    const across = tidy(await translate(text, source, target), target, kind);
    if (!looksUsable(text, across)) throw new TranslationUnavailable("unusable");
    const back = tidy(await translate(across, target, source), source, kind);
    if (!looksUsable(across, back)) throw new TranslationUnavailable("unusable");
    return {[target]: across, [source]: back} as Bilingual;
  })();
  try {
    return await withTimeout(work, timeout);
  } catch (error) {
    work.catch(() => {});
    if (error instanceof TranslationUnavailable) throw error;
    console.error("Translation failed", error instanceof Error ? error.name : "Unknown error");
    throw new TranslationUnavailable("failed");
  }
}

/**
 * The model on this server, or, for local browser tests only, a stand-in that never loads it. The stand-in is
 * refused on any Vercel deployment, so it can never post typed words for real.
 */
async function defaultTranslator(): Promise<Translator> {
  if (process.env.FGE_TRANSLATION === "fake") {
    if (process.env.VERCEL) throw new TranslationUnavailable("failed");
    return fakeTranslate;
  }
  if (process.env.FGE_TRANSLATION === "off") throw new TranslationUnavailable("failed");
  const {modelTranslate} = await import("./translation-model");
  return modelTranslate;
}

const fakePhrases: Array<Bilingual> = [
  {en: "Do you like dark or milk chocolate better", es: "Te gusta más el chocolate oscuro o el de leche"},
  {en: "Coffee or tea in the morning", es: "Café o té por la mañana"},
  {en: "Dark, always. Nothing with nuts", es: "Oscuro, siempre. Nada con nueces"},
  {en: "Coffee, black", es: "Café, negro"},
];

/** Tests' stand-in: known phrases both ways, anything else tagged with the language it was turned into ("ES: …"). */
export const fakeTranslate: Translator = async (text, from, to) => {
  const key = text.toLowerCase().replace(/[¿?.!]/g, "").replace(/\bchoc\b/, "chocolate").replace(/\s+/g, " ").trim();
  const known = fakePhrases.find((phrase) => phrase[from].toLowerCase() === key
    || (from === "en" && key.includes("dark chocolate") && phrase.en.startsWith("Do you like dark")));
  if (known) return known[to];
  if (text.includes("FAIL-TRANSLATION")) throw new Error("fake failure");
  return `${to.toUpperCase()}: ${text.replace(/^¿?(EN|ES): /, "")}`;
};
