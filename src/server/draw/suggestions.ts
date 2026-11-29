import en from "../../../messages/en.json";
import es from "../../../messages/es.json";

export type QuestionLanguage = "en" | "es";

/**
 * A tapped question idea is kept as its key, not its words, so each reader sees it in their own
 * language and the words never hint at the asker's. A question the asker types or edits is kept
 * exactly as written.
 */
const renderings = {en: en.draw.person.suggestionText, es: es.draw.person.suggestionText};
const questionSuggestions = Object.keys(renderings.en) as Array<keyof typeof renderings.en>;
type Suggestion = (typeof questionSuggestions)[number];

// sealed with the question, so the key is as private as typed words
const MARK = "\u0000suggestion:";

function isSuggestion(value: string): value is Suggestion {
  return questionSuggestions.some((key) => key === value);
}

/** The text to seal: the idea's key when the words are still exactly that idea in some language. */
export function storedQuestion(text: string, suggestion: string | null | undefined) {
  if (!suggestion || !isSuggestion(suggestion)) return text;
  const unchanged = Object.values(renderings).some((language) => language[suggestion] === text);
  return unchanged ? `${MARK}${suggestion}` : text;
}

/** What one reader sees: an idea in the reader's language, anything else as written. */
export function questionInLanguage(stored: string, language: QuestionLanguage) {
  if (!stored.startsWith(MARK)) return stored;
  const key = stored.slice(MARK.length);
  // an idea retired from the messages still reads as something rather than nothing
  return isSuggestion(key) ? renderings[language][key] : key;
}
