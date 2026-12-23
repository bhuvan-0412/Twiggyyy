const YES = new Set([
  "yes", "yeah", "yep", "yup", "y", "ok", "okay", "sure", "confirm", "confirmed", "proceed", "go", "place", "order", "alright", "absolutely", "definitely",
  "haan", "han", "haa", "ha", "ji", "theek", "thik", "karo", "kardo", "bilkul", "हाँ", "हां", "जी", "बिल्कुल", "करो", "ऑर्डर",
]);
const FILLER = new Set(["please", "pls", "the", "it", "this", "that", "my", "now", "ahead", "and", "hai", "bhai", "i", "looks", "good", "correct", "fine", "perfect", "great", "s", "है"]);
// Taken out as whole phrases, because "do kar do" means "make it two".
const PHRASES = /(?<![\p{L}\p{M}\p{N}])(?:kar (?:do|dijiye|de|dein)|kardijiye|do it|go for it|कर (?:दो|दीजिए|दें)|करदो)(?![\p{L}\p{M}\p{N}])/gu;

/**
 * True only for a plain yes. Any word we don't expect ("yes but make it two", "not sure", "ok, how spicy is it?")
 * means the user is asking for something else, so nothing is ordered and Genie asks again.
 */
export function isPlainYes(text: string): boolean {
  if (text.includes("?") || /[👎❌✋🚫]/u.test(text)) return false;
  const words = text.toLowerCase().replace(/[👍👌✅]/gu, " yes ").replace(PHRASES, " yes ")
    .split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean).map((w) => (/^ye+s+$/.test(w) ? "yes" : w));
  return words.some((w) => YES.has(w)) && words.every((w) => YES.has(w) || FILLER.has(w));
}
