import type { Language } from "./language";

// The sentences that ask for, or report, a commitment. They are written by code, so they are always true.
export const askToPlace: Record<Language, string> = {
  english: "Shall I place the order?",
  hinglish: "Order kar doon?",
  hindi: "ऑर्डर कर दूँ?",
};

export const notAdded: Record<Language, string> = {
  english: "Your cart is still empty, though. Shall I add it?",
  hinglish: "Lekin cart abhi khaali hai. Add kar doon?",
  hindi: "लेकिन कार्ट अभी खाली है। जोड़ दूँ?",
};

/** True if the text says food was added to the cart. */
export const claimsToAdd = (text: string) => /\b(i|i've|i have|we|we've) (have )?(just )?added\b|\badd kar (di|diya|diye)\b|जोड़ (दिया|दी|दिए)/iu.test(text);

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
