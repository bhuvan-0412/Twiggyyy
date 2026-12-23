import { isPlainYes } from "./approval";

// Common Hindi words in English letters. Words that are also English ("do", "to", "me", "main") are left out.
const HINGLISH = new Set(`aap aapka abhi accha achha andar aur bhai bhi bhook bolo chahiye chaiye dedo dikhao ek haan hai hain hoon hua jaldi
  ka kaisa kam kar karo karna karunga ke khana khane ki kitna kitne kuch kya kyu lagi liye mat matlab meetha mera mere mila mangao mangwa mangwao
  mujhe nahi nahin paas sasta sab teekha teen thoda wala wali yaar zyada`.split(/\s+/));

export type Language = "english" | "hinglish" | "hindi";

/** The language to reply in. A bare "yes" says nothing about language, so the message before it decides. */
export function replyLanguage(userMessages: string[]): Language {
  const text = userMessages.findLast((t) => !isPlainYes(t)) ?? userMessages.at(-1) ?? "";
  if (/\p{Script=Devanagari}/u.test(text)) return "hindi";
  return (text.toLowerCase().match(/[a-z]+/g) ?? []).some((word) => HINGLISH.has(word)) ? "hinglish" : "english";
}
