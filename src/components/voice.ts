"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { join, listen, type Recognition } from "./listen";
import { startRecording, transcribe, type Recording } from "./record";
import { stopSpeaking } from "./speak";

type SpeechWindow = { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
const recogniser = () => (window as SpeechWindow).SpeechRecognition ?? (window as SpeechWindow).webkitSpeechRecognition;

export type VoiceLanguage = "en-IN" | "hi-IN";

const PROBLEMS: Record<string, string> = {
  "not-allowed": "Genie can't use the microphone. Allow it in your browser's settings, or type instead.",
  "service-not-allowed": "This browser doesn't allow voice input. Please type instead.",
  "audio-capture": "No microphone was found. Please type instead.",
  network: "Voice input needs an internet connection. Please type instead.",
  aborted: "Listening was interrupted. Tap the microphone to go on.",
};

/** Listens for messages. `onText` gets the words so far, and `onSend` a message that is ready to send. */
export function useVoice(callbacks: { onText: (text: string) => void; onSend: (text: string) => void }) {
  const supported = useSyncExternalStore(() => () => {}, () => Boolean(recogniser()), () => false);
  const [listening, setListening] = useState(false);
  const [soon, setSoon] = useState(false);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState("");
  const session = useRef<ReturnType<typeof listen> | null>(null);
  const recording = useRef<Recording | undefined>(undefined);
  const turn = useRef(0); // Goes up when a message is cancelled, so its late results are ignored.
  const starting = useRef(false);
  // Listening outlives a render, so it must call the newest callbacks.
  const latest = useRef(callbacks);
  useEffect(() => { latest.current = callbacks; });

  const drop = () => { turn.current++; starting.current = false; session.current?.cancel(); session.current = null; recording.current?.cancel(); recording.current = undefined; };
  const cancel = () => { drop(); setListening(false); setSoon(false); setChecking(false); };
  useEffect(() => {
    // Never keep the microphone on in a tab the customer has left.
    const hide = () => { if (document.hidden) session.current?.keep(); };
    document.addEventListener("visibilitychange", hide);
    return () => { document.removeEventListener("visibilitychange", hide); drop(); stopSpeaking(); };
  }, []);

  const start = async (language: VoiceLanguage, before: string) => {
    const Recogniser = recogniser();
    if (!Recogniser || session.current || starting.current) return;
    const mine = ++turn.current;
    starting.current = true;
    stopSpeaking(); // Or Genie would hear itself.
    setProblem("");
    try {
      const started = await startRecording(); // Also asks for the microphone, so the customer is asked only once.
      if (mine !== turn.current) return started?.cancel();
      recording.current = started;
    } catch (e) {
      if (mine !== turn.current) return;
      const problem = { NotFoundError: "audio-capture", NotAllowedError: "not-allowed" }[(e as Error).name];
      if (problem) { starting.current = false; return setProblem(PROBLEMS[problem]!); }
    }
    starting.current = false;
    setListening(true);
    let ended = false;
    const started = listen({
      Recogniser, language, before,
      continuous: !/Android/i.test(navigator.userAgent), // Chrome on Android repeats words in this mode.
      onText: (text) => latest.current.onText(text),
      onSoon: setSoon,
      onEnd: async ({ spoken, send, error }) => {
        ended = true;
        session.current = null;
        setListening(false);
        if (error) setProblem(PROBLEMS[error] ?? "Voice input stopped working. Please type instead.");
        const audio = recording.current;
        recording.current = undefined;
        let final = spoken;
        if (audio) {
          setChecking(true);
          final = await transcribe(audio, spoken, language);
          if (mine !== turn.current) return;
          setChecking(false);
        }
        const text = join(before, final);
        if (send) latest.current.onSend(text); else latest.current.onText(text);
      },
    });
    if (!ended) session.current = started;
  };
  return { supported, listening, soon, checking, problem, start, cancel, keep: () => session.current?.keep(), send: () => session.current?.send() };
}
