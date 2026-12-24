import type { UIMessage } from "ai";
import type { Allergen, Diet } from "../domain";
import { isPlainYes } from "./approval";

/** What the customer asked for in the chat itself, on top of their saved profile. Read by code, so the AI can't forget it. */
export type ChatLimits = {
  allergens: Allergen[]; diet?: Diet; maxTotal?: number;
  /** Allergies they mentioned that restaurants give us no data on, such as sesame. We can only warn about these. */
  unknownAllergies?: string[];
};

const NUTS: Allergen[] = ["peanut", "tree_nut"];
const WORDS: Record<string, Allergen[]> = {
  peanut: ["peanut"], peanuts: ["peanut"], groundnut: ["peanut"], groundnuts: ["peanut"], moongfali: ["peanut"], mungfali: ["peanut"], "मूंगफली": ["peanut"], "मूँगफली": ["peanut"],
  "tree nut": ["tree_nut"], "tree nuts": ["tree_nut"], cashew: ["tree_nut"], cashews: ["tree_nut"], kaju: ["tree_nut"], almond: ["tree_nut"], almonds: ["tree_nut"], badam: ["tree_nut"],
  nut: NUTS, nuts: NUTS,
  dairy: ["dairy"], milk: ["dairy"], lactose: ["dairy"], doodh: ["dairy"], "दूध": ["dairy"],
  gluten: ["gluten"], wheat: ["gluten"], soy: ["soy"], soya: ["soy"],
  egg: ["egg"], eggs: ["egg"], anda: ["egg"], ande: ["egg"], "अंडा": ["egg"], "अंडे": ["egg"],
  shellfish: ["shellfish"], prawn: ["shellfish"], prawns: ["shellfish"], shrimp: ["shellfish"], shrimps: ["shellfish"], crab: ["shellfish"],
};
const START = "(?<![\\p{L}\\p{M}\\p{N}])";
const END = "(?![\\p{L}\\p{M}\\p{N}])";
const FOOD = `${START}(?:${Object.keys(WORDS).sort((a, b) => b.length - a.length).join("|")})${END}`;
// "no milk, egg biryani please" asks for egg biryani.
const NOT_A_DISH = "(?!\\s+(?:biryani|fried|rice|curry|masala|dosa|roll|chikki|noodles|fry))";
const MORE = `(?:\\s*(?:,|&|/|\\+)\\s*(?:(?:and|or|nor)\\s+)?${FOOD}${NOT_A_DISH}|\\s+(?:and|or|nor|aur|ya|और|या)\\s+(?:any\\s+)?${FOOD}${NOT_A_DISH})*`;
const LIST = `${FOOD}${MORE}`;
const AVOID = `${START}(?:no|not any|without|avoid(?:ing)?|skip|exclud(?:e|ing)|minus|free (?:of|from)|allergic(?: to)?|allergy(?: to)?|allergies(?: to)?|intolerant(?: to)?|hate|bina|बिना`
  + "|(?:don['’]?t|do not|can['’]?t|cannot|can not|never|shouldn['’]?t|should not) (?:eat|have|want|add|include|put|take|use|like|digest|tolerate))";
const FILLER = "(?:\\s*:)?(?:\\s+(?:any|the|all|with|to|traces of|containing|anything|but|except|foods?|like))*";
// Things we have no data on, as in "no onion, garlic or peanuts".
const OTHERS = `(?:\\s+(?!thanks|thank|problem|worries|issues?|${FOOD})[\\p{L}]+(?:\\s*,|\\s+(?:and|or|nor)(?=\\s))){1,3}`;
const BEFORE = new RegExp(`${AVOID}${FILLER}(?:\\s+(${LIST})|${OTHERS}\\s+(${FOOD}${NOT_A_DISH}${MORE}))`, "giu");
const AFTER = new RegExp(`(${LIST})[\\s-]*(?:(?:se|ki|से|की)\\s+)?(?:free|allerg\\p{L}*|intoleran\\p{L}*|एलर्जी|nahi|nahin|mat|na ho|ke bina|नहीं|मत|के बिना)${END}`, "giu");
const LIFTED = new RegExp(`${START}(?:not|no longer) allergic to\\s+(${LIST})|(${LIST})\\s+(?:is|are) (?:fine|ok|okay|allowed)${END}`, "giu");
const EACH_FOOD = new RegExp(FOOD, "giu");
const allergensIn = (text: string) => [...text.matchAll(EACH_FOOD)].flatMap((m) => WORDS[m[0].toLowerCase()]!);

const DIET = new RegExp(`${START}(?:i['’]?m|i am|we['’]?re|we are|main|mai|mein|hum|मैं|हम)\\s+(?:(?:a|an|all|pure|strict|strictly|shudh)\\s+)*(vegetarian|veg|vegan|jain|eggetarian|शाकाहारी|जैन)${END}`, "iu");
const NOT_VEG = /\b(?:not (?:a )?(?:vegetarian|veg|vegan|jain)|i (?:do )?eat (?:meat|chicken|fish|non-?\s?veg))\b/i;
const DIETS: Record<string, Diet> = { jain: "jain", "जैन": "jain", eggetarian: "eggetarian" };

const RUPEES = "(?:₹|rs\\.?|inr|rupees?|rupaye|रुपये|रुपए|bucks)";
const NOT_MONEY = `(?![\\d,.]*\\d)(?!\\s*(?:min|hour|hr|km|cal|kcal|people|person|%))(?!\\s*${RUPEES}?\\s*(?:each|per|a (?:piece|plate|person|dish)))`;
const PRICE = [
  new RegExp(`(?:under|below|within|less than|up ?to|at most|max(?:imum)?|(?:not|no) more than|cheaper than|budget)\\s*(?:is|of|to)?\\s*${RUPEES}?\\s*(\\d[\\d,]*)${NOT_MONEY}`, "giu"),
  new RegExp(`(\\d[\\d,]*)\\s*${RUPEES}?\\s*(?:ke andar|ke under|se kam|se neeche|tak|max|maximum|के अंदर|से कम|तक)${END}`, "giu"),
];
const ANY_PRICE = /\b(?:any price|price (?:doesn['’]?t|does not) matter|no (?:budget|price|limit)|(?:ignore|forget) (?:the|my) (?:budget|limit|price))\b/i;
/** Smaller numbers are minutes, spice levels or quantities. */
const LOWEST_PRICE = 50;

// Foods that contain an allergen. Read only as part of an allergy: "no butter" may just be a matter of taste.
const CONTAINS: Record<string, Allergen[]> = {
  paneer: ["dairy"], cheese: ["dairy"], curd: ["dairy"], butter: ["dairy"], ghee: ["dairy"], cream: ["dairy"], yogurt: ["dairy"], yoghurt: ["dairy"],
  walnut: ["tree_nut"], walnuts: ["tree_nut"], pistachio: ["tree_nut"], pistachios: ["tree_nut"], pista: ["tree_nut"], hazelnut: ["tree_nut"], hazelnuts: ["tree_nut"], akhrot: ["tree_nut"],
  maida: ["gluten"], atta: ["gluten"], bread: ["gluten"], tofu: ["soy"], lobster: ["shellfish"], seafood: ["shellfish"],
};
const NO_DATA = new Set(`sesame til mustard sarson fish seafood celery lupin sulphites sulfites coconut nariyal corn maize mushroom mushrooms onion onions pyaz garlic lehsun
  tomato tomatoes brinjal chickpea chickpeas chana besan lentils dal chilli chillies pepper capsicum potato potatoes banana mango kiwi strawberry strawberries citrus lemon msg honey
  chicken mutton meat तिल सरसों मछली`.split(/\s+/));
const ALLERGIC_TO = new RegExp(`${START}(?:allergic|allergy|allergies|intolerant|intolerance)\\s*(?:to|:)\\s*([^.!?;\\n]+)`, "giu");
const ALLERGY_OF = new RegExp(`([\\p{L}\\p{M}]+)\\s+(?:(?:se|ki|से|की)\\s+)?(?:allerg\\p{L}*|intoleran\\p{L}*|एलर्जी)`, "giu");
const NOT_A_FOOD = new Set(`it this that these those them something anything everything nothing some any the a an all certain spicy food foods stuff most many few
  my your his her their our no have has had not am is are im and or with severe serious bad food mild known other nut`.split(/\s+/));

/** The foods in "allergic to sesame, soy and kiwi, get me noodles": the list ends at the first thing that isn't a food we know. */
function allergyFoods(text: string): string[] {
  const foods: string[] = [];
  for (const [, list] of text.matchAll(ALLERGIC_TO)) {
    for (const [i, item] of list!.toLowerCase().split(/\s*[,&/+]\s*|\s+(?:and|or|nor|aur|ya|और|या)\s+/).entries()) {
      const word = item.replace(/^(?:(?:and|or|the|all|any|raw|fresh)\s+)+/, "").split(/[^\p{L}\p{M}]+/u).find(Boolean);
      if (!word) continue;
      const known = Object.hasOwn(WORDS, word) || word === "tree" || Object.hasOwn(CONTAINS, word) || NO_DATA.has(word);
      // The first thing after "allergic to" is a food even if we have never heard of it.
      if (!known && (i > 0 || NOT_A_FOOD.has(word))) break;
      foods.push(word);
    }
  }
  for (const [, word] of text.matchAll(ALLERGY_OF)) {
    const food = word!.toLowerCase();
    if (Object.hasOwn(CONTAINS, food) || NO_DATA.has(food)) foods.push(food);
  }
  return [...new Set(foods)];
}

function readMessage(text: string) {
  const lifted = [...text.matchAll(LIFTED)].flatMap((m) => allergensIn(m[0]));
  const rest = text.replace(LIFTED, " ").replace(/(?:not|no longer) allergic to [^.!?;\n,]+/giu, " ");
  const vegan = /\b(?:i['’]?m|i am|we['’]?re|we are)\s+(?:a\s+)?vegan\b|\bvegan (?:food|meal|dish)/i.test(rest);
  const avoid = [
    ...[...rest.matchAll(BEFORE), ...rest.matchAll(AFTER)].flatMap((m) => allergensIn(m[1] ?? m[2]!)),
    ...(/\beggless\b/i.test(rest) || vegan ? ["egg" as const] : []), ...(vegan ? ["dairy" as const] : []),
  ];
  const foods = allergyFoods(rest);
  avoid.push(...foods.flatMap((f) => (Object.hasOwn(CONTAINS, f) ? CONTAINS[f]! : [])));
  const said = DIET.exec(rest)?.[1]?.toLowerCase();
  const prices = PRICE.flatMap((p) => [...rest.matchAll(p)].map((m) => Number(m[1]!.replaceAll(",", "")))).filter((n) => n >= LOWEST_PRICE);
  return {
    avoid, lifted,
    unknown: foods.flatMap((f) => (f === "seafood" ? ["fish"] : f === "tree" || Object.hasOwn(WORDS, f) || Object.hasOwn(CONTAINS, f) ? [] : [f])),
    /** "I'm not allergic to sesame" takes back an earlier warning. */
    cleared: allergyFoods([...text.matchAll(/(?:not|no longer) (allergic to [^.!?;\n]+)/giu)].map((m) => m[1]).join(". ")),
    /** An allergy is about the person. "No peanuts" may be about this meal. */
    lasting: /allerg|intoleran|एलर्जी/i.test(rest),
    diet: said ? DIETS[said] ?? "veg" : NOT_VEG.test(rest) ? null : undefined,
    maxTotal: ANY_PRICE.test(rest) ? null : prices.length > 0 ? Math.min(...prices) : undefined,
  };
}

const outputs = (m: UIMessage, tool: string) => m.parts.flatMap((p) =>
  p.type === "dynamic-tool" && p.toolName === tool && p.state === "output-available" ? [p.output as Record<string, unknown>] : []);

/**
 * Allergies and diet last for the whole conversation, "no peanuts" until the next order is placed, and a price
 * limit until a bill has been shown. After that the customer can see the price and choose for themselves.
 */
export function chatLimits(messages: UIMessage[]): ChatLimits {
  const lasting = new Set<Allergen>();
  const thisOrder = new Set<Allergen>();
  const unknown = new Set<string>();
  let diet: Diet | undefined;
  let maxTotal: number | undefined;
  for (const message of messages) {
    if (message.role === "assistant") {
      if (outputs(message, "place_order").some((o) => o.placed)) thisOrder.clear();
      if (outputs(message, "add_to_cart").some((o) => o.bill)) maxTotal = undefined;
      continue;
    }
    const text = message.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ");
    const read = readMessage(text);
    for (const a of read.lifted) { lasting.delete(a); thisOrder.delete(a); }
    for (const a of read.avoid) (read.lasting ? lasting : thisOrder).add(a);
    for (const f of read.cleared) unknown.delete(f);
    for (const f of read.unknown) unknown.add(f);
    if (read.diet !== undefined) diet = read.diet ?? undefined;
    if (read.maxTotal !== undefined) maxTotal = read.maxTotal ?? undefined;
    // Accepting something Genie offered, with its price, accepts that price.
    if (isPlainYes(text)) maxTotal = undefined;
  }
  return { allergens: [...new Set([...lasting, ...thisOrder])], diet, maxTotal, unknownAllergies: [...unknown] };
}
