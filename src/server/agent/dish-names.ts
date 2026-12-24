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

/** Several dishes asked for together, or none if the message isn't simply asking for them. */
export function dishesAskedTogether(text: string, kinds: Iterable<string>): string[] {
  const named = NOT_ASKING.test(text) ? [] : namedDishes(text, kinds);
  return named.length > 1 ? named : [];
}
