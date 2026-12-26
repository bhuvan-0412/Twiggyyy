const plain = (name: string) => name.toLowerCase().replace(/^(?:veg|hyderabadi) /, "");
/** These mention a dish without asking for it. */
const NOT_ASKING = /\b(?:swap|instead|replace|remove|change|without|not|no|don['’]?t|cancel|than|or|badal|hata|hatao|nahi|ya)\b|नहीं|हटा|बदल/iu;

/** The kinds of dish a message names, such as ["Masala Dosa", "Gulab Jamun"]. Longer names win, so "egg fried rice" isn't also "fried rice". */
export function namedDishes(text: string, kinds: Iterable<string>): string[] {
  let rest = ` ${text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")} `;
  const found: string[] = [];
  for (const kind of [...kinds].sort((a, b) => plain(b).length - plain(a).length)) {
    const name = new RegExp(` ${plain(kind)}(?:e?s)? `, "g");
    if (!name.test(rest)) continue;
    rest = rest.replace(name, " | ");
    found.push(kind);
  }
  return found;
}

/** The dish most like one they can't have, judged by the end of its name: "Egg Fried Rice" gives "Schezwan Fried Rice". */
export function closestDish(name: string, kinds: Iterable<string>): string | undefined {
  const words = name.toLowerCase().split(" ").reverse();
  const shared = (kind: string) => {
    const other = kind.toLowerCase().split(" ").reverse();
    const differs = words.findIndex((w, i) => w !== other[i]);
    return differs === -1 ? words.length : differs;
  };
  const [best] = [...kinds].map((kind) => ({ kind, score: shared(kind) })).sort((a, b) => b.score - a.score);
  return best && best.score > 0 ? best.kind : undefined;
}

const ABOUT = /\?|\b(?:how|what|which|why|where|when|is|are|does|do you|tell|track|status|rating|kya|kaisa|kaisi|kitna|kitne|kahan|kab)\b|क्या|कैसा|कितन|कहाँ|कब/iu;
/** Dishes the message asks for, but not ones it only mentions or asks about. */
export const dishesWanted = (text: string, kinds: Iterable<string>): string[] => (NOT_ASKING.test(text) || ABOUT.test(text) ? [] : namedDishes(text, kinds));

/** Several dishes asked for together, or none if the message isn't simply asking for them. */
export function dishesAskedTogether(text: string, kinds: Iterable<string>): string[] {
  const named = NOT_ASKING.test(text) ? [] : namedDishes(text, kinds);
  return named.length > 1 ? named : [];
}
