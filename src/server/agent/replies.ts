import { isPlainYes } from "./approval";
import type { Language } from "./language";

// The sentences that ask for, or report, a commitment. They are written by code, so they are always true.
export const askToPlace: Record<Language, string> = {
  english: "Shall I place the order?",
  hinglish: "Order kar doon?",
  hindi: "ऑर्डर कर दूँ?",
};

/** When the AI stopped before it could explain the bill it had already made. */
export const soFar: Record<Language, string> = {
  english: "This is your cart so far. Check that it's what you wanted.",
  hinglish: "Abhi aapke cart mein yeh hai. Ek baar check kar lijiye.",
  hindi: "अभी आपके कार्ट में यह है। एक बार देख लीजिए।",
};

export const notAdded: Record<Language, string> = {
  english: "Your cart is still empty, though. Shall I add it?",
  hinglish: "Lekin cart abhi khaali hai. Add kar doon?",
  hindi: "लेकिन कार्ट अभी खाली है। जोड़ दूँ?",
};

const list = (items: string[], and: string) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} ${and} ${items.at(-1)}` : items.join());

/** For allergies that restaurants give us no data on. Written by code, because a missing warning could hurt someone. */
export const cannotCheck: Record<Language, (foods: string[]) => string> = {
  english: (f) => `I can't check for ${list(f, "or")}, because restaurants don't list it with us. Please ask the restaurant before you order.`,
  hinglish: (f) => `Main ${list(f, "ya")} check nahi kar sakta, kyunki restaurants humein iski jaankari nahi dete. Order se pehle restaurant se zaroor poochhein.`,
  hindi: (f) => `मैं ${list(f, "या")} की जाँच नहीं कर सकता, क्योंकि रेस्टोरेंट हमें इसकी जानकारी नहीं देते। ऑर्डर से पहले रेस्टोरेंट से ज़रूर पूछें।`,
};

/** For dishes they asked for that didn't make it into the cart, when the reply doesn't say so. */
export const leftOut: Record<Language, (dishes: string[]) => string> = {
  english: (d) => `This order doesn't include ${list(d, "or")}.`,
  hinglish: (d) => `Is order mein ${list(d, "aur")} nahi hai.`,
  hindi: (d) => `इस ऑर्डर में ${list(d, "और")} नहीं है।`,
};

const NOTES = /^(?:I can't check for .+ before you order\.|Main .+ check nahi kar sakta, .+|मैं .+ की जाँच नहीं कर सकता, .+|This order doesn't include .+\.|Is order mein .+ nahi hai\.|इस ऑर्डर में .+ नहीं है।)$/u;
/** True for a sentence our code added to a reply, rather than the model. */
export const isOurNote = (text: string) => Object.values(askToPlace).includes(text) || NOTES.test(text);

/** True if the text says food was added to the cart. */
export const claimsToAdd = (text: string) => /\b(i|i've|i have|we|we've) (have )?(just )?added\b|\band (have )?added\b|\badd kar (di|diya|diye)\b|जोड़ (दिया|दी|दिए)/iu.test(text);

export const whichDish: Record<Language, string> = {
  english: "What would you like to eat?",
  hinglish: "Aap kya khana chahenge?",
  hindi: "आप क्या खाना चाहेंगे?",
};

/** True for a request for details that isn't put as a question, like "Please tell me which dish you want two of." */
export const asksWithoutQuestion = (text: string) => !text.includes("?") && /\b(?:tell me|let me know|bata(?:o|iye|yein|en)|specify)\b.*\b(?:what|which|kya|kaun|kaunsa|kaunsi)\b|\b(?:kya|kaun|kaunsa|kaunsi)\b.*\bbata|(?:क्या|कौन).*बता/iu.test(text);

const SHOW_BILL = /^\s*(?:(?:please\s+)?(?:show\s+(?:me\s+)?(?:the\s+|my\s+)?bill|review\s+(?:the\s+|my\s+)?order|check\s?out)|bill\s+dikha\s?(?:o|do|dijiye)|बिल दिखा(?:ओ|इए| दो))(?:\s+please)?[\s.!।]*$/iu;
/** True for "order it", "place the order" or "show me the bill". After some other question from Genie, "order it" may be its answer. */
export const wantsBill = (text: string, lastReply: string) =>
  SHOW_BILL.test(text) || (isPlainYes(text) && /\border\b|\bplace\b|ऑर्डर/iu.test(text) && (!lastReply.includes("?") || asksToPlace(lastReply)));

/** True if the text already ends by asking to place the order. */
export const asksToPlace = (text: string) => /(\bplace\b|\bkar (doon|dun|du|dein|de)\b|कर दूँ)[^.!?।]*\?\s*$/iu.test(text);

export const placed: Record<Language, (restaurant: string, minutes: number) => string> = {
  english: (r, m) => `Your order from ${r} is placed. It should arrive in about ${m} minutes.`,
  hinglish: (r, m) => `${r} se aapka order ho gaya hai. Lagbhag ${m} minute mein aa jayega.`,
  hindi: (r, m) => `${r} से आपका ऑर्डर हो गया है। लगभग ${m} मिनट में पहुँच जाएगा।`,
};

export const askAgain: Record<Language, (total: number) => string> = {
  english: (t) => `Nothing is ordered yet. The total is ₹${t}, and I ask twice for anything above ₹2,000. Shall I go ahead?`,
  hinglish: (t) => `Abhi order nahi hua hai. Total ₹${t} hai, aur ₹2,000 se upar main do baar poochta hoon. Order kar doon?`,
  hindi: (t) => `अभी ऑर्डर नहीं हुआ है। कुल ₹${t} है, और ₹2,000 से ऊपर मैं दो बार पूछता हूँ। ऑर्डर कर दूँ?`,
};
