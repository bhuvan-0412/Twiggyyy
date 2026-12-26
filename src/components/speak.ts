import { useSyncExternalStore } from "react";

// Genie's voice. The volume is remembered in this browser.
const KEY = "genie-volume", VOICE_KEY = "genie-voice";
const SAMPLE = "This is how loud I am.";

/** `voice` is the name of the voice the customer chose, or empty for the best one we find. */
let state = { volume: 1, speaking: false, voice: "" };
let loaded = false;
const listeners = new Set<() => void>();
const update = (change: Partial<typeof state>) => { state = { ...state, ...change }; listeners.forEach((l) => l()); };
const START = state;

function snapshot() {
  if (!loaded) {
    loaded = true;
    try {
      const saved = window.localStorage.getItem(KEY);
      if (saved !== null && Number(saved) >= 0 && Number(saved) <= 1) state = { ...state, volume: Number(saved) };
      state = { ...state, voice: window.localStorage.getItem(VOICE_KEY) ?? "" };
    } catch { /* Private browsing can block storage. */ }
  }
  return state;
}
export const useGenieVoice = () =>
  useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, snapshot, () => START);

type Voice = Pick<SpeechSynthesisVoice, "name" | "lang">;
const isHindi = (text: string) => /\p{Script=Devanagari}/u.test(text);
/** Hindi voices first for Hindi. For English, an Indian voice says dish names best, even if it is a Hindi one. */
function score({ name, lang }: Voice, hindi: boolean) {
  const language = lang.replace("_", "-").toLowerCase();
  const match = language.startsWith("hi") ? (hindi ? 100 : 60) : hindi ? 0 : language === "en-in" ? 100 : language === "en-gb" ? 40 : language.startsWith("en") ? 30 : 0;
  return match && match + (/natural|neural|premium|enhanced/i.test(name) ? 25 : /google/i.test(name) ? 15 : 0);
}
export const canSpeak = (voice: Voice) => score(voice, false) > 0;

/** The chosen voice if it can read this text, or else the best one there is. */
export function pickVoice<V extends Voice>(voices: V[], text: string, chosen = ""): V | undefined {
  const usable = voices.filter((v) => score(v, isHindi(text)) > 0).sort((a, b) => score(b, isHindi(text)) - score(a, isHindi(text)));
  return usable.find((v) => v.name === chosen) ?? usable[0];
}

const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
function inWords(n: number): string {
  if (n < 20) return ONES[n]!;
  if (n < 100) return TENS[Math.floor(n / 10) - 2]! + (n % 10 ? ` ${ONES[n % 10]}` : "");
  const [size, name] = n < 1000 ? [100, "hundred"] : n < 100_000 ? [1000, "thousand"] : [100_000, "lakh"];
  return `${inWords(Math.floor(n / size))} ${name}${n % size ? ` ${inWords(n % size)}` : ""}`;
}
/** Hindi voices read digits in Hindi, so an English sentence needs its numbers in words. */
export const numbersInWords = (text: string) => text.replace(/\d[\d,]*(?!\d)/g, (n) => inWords(Number(n.replaceAll(",", ""))));

const NOTEWORTHY = /[?؟]|allerg|can't|cannot|couldn't|\bnot?\b|n't|\bonly\b|instead|\bbut\b|however|except|sorry|\bover\b|above|more than|closed|contain|include|replac|remov|unavailable|nahi|lekin|sirf|नहीं|लेकिन|सिर्फ/i;
/** What to say with a bill: every warning and question, but not the sentences that only repeat what the bill says. */
export function spokenBill(text: string, bill: { restaurant: string; items: { name: string; quantity: number }[]; total: number }): string {
  const repeats = (s: string) => !NOTEWORTHY.test(s) && [bill.restaurant, ...bill.items.map((i) => i.name)].some((n) => s.toLowerCase().includes(n.replace(/ \(.*$/, "").toLowerCase()));
  const kept = split(text).filter((s) => !repeats(s));
  const question = kept.at(-1)?.endsWith("?") ? kept.pop()! : "";
  const total = `${bill.items.map((i) => `${i.quantity} ${i.name.replace(/ \(Regular\)$/, "").replace(/[()]/g, "")}`).join(", ")} from ${bill.restaurant}: ₹${bill.total}.`;
  return [...kept, total, question].filter(Boolean).join(" ");
}

const split = (text: string): string[] => text.match(/\S[\s\S]*?(?:[.!?।]+(?=\s|$)|$)/g) ?? [];
/** One sentence at a time: a new volume can then apply at once, and Chrome doesn't cut long replies short. */
export const sentences = (text: string) =>
  split(text.replace(/₹\s?([\d,]+)/g, "$1 rupees"));

let queue: string[] = [];
let whenDone: (() => void) | undefined;
let turn = 0; // Tells a finished sentence from one that was stopped.
let playing: SpeechSynthesisUtterance | undefined; // Kept, or Chrome may forget it and never say it ended.

function next() {
  const mine = ++turn;
  if (window.speechSynthesis.speaking || window.speechSynthesis.pending) window.speechSynthesis.cancel();
  if (queue.length === 0 || snapshot().volume === 0) {
    const done = whenDone;
    queue = []; whenDone = undefined; playing = undefined;
    update({ speaking: false });
    done?.();
    return;
  }
  const text = queue[0]!;
  const voice = pickVoice(window.speechSynthesis.getVoices(), text, state.voice);
  const words = new SpeechSynthesisUtterance(!isHindi(text) && voice?.lang.startsWith("hi") ? numbersInWords(text) : text);
  if (voice) words.voice = voice;
  words.lang = voice?.lang ?? (isHindi(text) ? "hi-IN" : "en-IN");
  words.volume = state.volume;
  words.onend = words.onerror = () => { if (mine === turn) { queue.shift(); next(); } };
  playing = words;
  window.speechSynthesis.speak(playing);
}

/** Reads a reply aloud in the language it is written in. `onDone` isn't called if it is stopped early. */
export function speak(text: string, onDone?: () => void) {
  if (!("speechSynthesis" in window)) return onDone?.();
  queue = sentences(text);
  whenDone = onDone;
  if (queue.length > 0 && snapshot().volume > 0) update({ speaking: true });
  next();
}

export function stopSpeaking() {
  turn++;
  queue = []; whenDone = undefined; playing = undefined;
  if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  if (state.speaking) update({ speaking: false });
}

export function setVoice(voice: string) {
  snapshot();
  update({ voice });
  try { window.localStorage.setItem(VOICE_KEY, voice); } catch { /* It still works until the page is closed. */ }
}

let settle: ReturnType<typeof setTimeout> | undefined;
/** Changes the volume. Genie repeats the current sentence at the new volume, or says a short sample if `sample`. */
export function setVolume(volume: number, sample: boolean) {
  snapshot();
  update({ volume });
  try { window.localStorage.setItem(KEY, String(volume)); } catch { /* It still works until the page is closed. */ }
  clearTimeout(settle);
  settle = setTimeout(() => { if (queue.length > 0) next(); else if (sample && volume > 0) speak(SAMPLE); }, 300);
}
