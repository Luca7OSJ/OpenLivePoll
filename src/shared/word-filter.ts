import { Profanity } from "@2toad/profanity";
import { normalizeWord, type TextFilterLanguage } from "./model";

const wholeWords = new Profanity({ wholeWord: true, unicodeWordBoundaries: true });
// Japanese and Chinese frequently combine words without whitespace.
const continuousText = new Profanity({ wholeWord: false, unicodeWordBoundaries: true });

export function matchesWordFilter(text: string, languages: readonly TextFilterLanguage[]) {
  if (!languages.length) return false;
  const normalized = normalizeWord(text.normalize("NFKC"));
  // Match each language separately so the library only caches one pattern per dictionary.
  return languages.some((language) => (language === "ja" || language === "zh" ? continuousText : wholeWords)
    .exists(normalized, [language]));
}
