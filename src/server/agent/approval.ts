const YES = new Set([
  "yes", "yeah", "yep", "yup", "y", "ok", "okay", "sure", "confirm", "confirmed", "proceed", "go", "place", "order",
  "haan", "han", "haa", "ha", "ji", "theek", "thik", "karo", "kardo", "हाँ", "हां", "जी",
]);
const FILLER = new Set(["please", "pls", "the", "it", "this", "my", "now", "ahead", "do", "and", "kar", "hai", "bhai", "i", "looks", "good", "correct"]);

/**
 * True only for a plain yes. Any word we don't expect ("yes but make it two", "not sure", "ok, how spicy is it?")
 * means the user is asking for something else, so nothing is ordered and Genie asks again.
 */
export function isPlainYes(text: string): boolean {
  if (text.includes("?")) return false;
  const words = text.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  return words.some((w) => YES.has(w)) && words.every((w) => YES.has(w) || FILLER.has(w));
}
