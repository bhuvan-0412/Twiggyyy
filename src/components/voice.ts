"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

// Speech recognition isn't in TypeScript's browser types yet. This is the part we use.
type Recognition = {
  lang: string; interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; abort(): void; stop(): void;
};
type SpeechWindow = { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
const recogniser = () => (window as SpeechWindow).SpeechRecognition ?? (window as SpeechWindow).webkitSpeechRecognition;

export type VoiceLanguage = "en-IN" | "hi-IN";

const PROBLEMS: Record<string, string> = {
  "not-allowed": "Genie can't use the microphone. Allow it in your browser's settings, or type instead.",
  "service-not-allowed": "This browser doesn't allow voice input. Please type instead.",
  "audio-capture": "No microphone was found. Please type instead.",
  "no-speech": "I didn't hear anything. Tap the microphone and try again.",
  network: "Voice input needs an internet connection. Please type instead.",
};

/** Reads a reply aloud in the language it is written in. */
export function speak(text: string) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  if (!text) return;
  const words = new SpeechSynthesisUtterance(text.replace(/₹\s?([\d,]+)/g, "$1 rupees"));
  words.lang = /\p{Script=Devanagari}/u.test(text) ? "hi-IN" : "en-IN";
  window.speechSynthesis.speak(words);
}
export const stopSpeaking = () => { if ("speechSynthesis" in window) window.speechSynthesis.cancel(); };

/** Listens for one message. `onHeard` gets the words so far, and `onDone` the finished message. */
export function useVoice({ onHeard, onDone }: { onHeard: (text: string) => void; onDone: (text: string) => void }) {
  const supported = useSyncExternalStore(() => () => {}, () => Boolean(recogniser()), () => false);
  const [listening, setListening] = useState(false);
  const [problem, setProblem] = useState("");
  const current = useRef<Recognition | null>(null);
  useEffect(() => () => { current.current?.abort(); stopSpeaking(); }, []);

  const start = (language: VoiceLanguage) => {
    const Recogniser = recogniser();
    if (!Recogniser || current.current) return;
    stopSpeaking(); // Or Genie would hear itself.
    setProblem("");
    const recognition = new Recogniser();
    let heard = "";
    let failed = false;
    recognition.lang = language;
    recognition.interimResults = true;
    recognition.onresult = ({ results }) => {
      heard = Array.from(results, (r) => r[0]!.transcript).join("").trim();
      onHeard(heard);
    };
    recognition.onerror = ({ error }) => {
      failed = true;
      if (error !== "aborted") setProblem(PROBLEMS[error] ?? "Voice input stopped working. Please type instead.");
    };
    recognition.onend = () => {
      current.current = null;
      setListening(false);
      if (heard && !failed) onDone(heard);
    };
    current.current = recognition;
    try { recognition.start(); setListening(true); } catch { current.current = null; setProblem("Voice input stopped working. Please type instead."); }
  };
  const stop = useCallback(() => current.current?.stop(), []);
  const cancel = useCallback(() => current.current?.abort(), []);
  return { supported, listening, problem, start, stop, cancel };
}
