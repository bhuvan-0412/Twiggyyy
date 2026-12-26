"use client";

import { useEffect, useState } from "react";
import { canSpeak, pickVoice, setVoice, speak, useGenieVoice } from "./speak";

const SAMPLE = "Hi, I'm Genie. One pav bhaji from Chaat House: ₹184. Shall I place the order?";
const LANGUAGES: Record<string, string> = { "en-in": "Indian English", "hi-in": "Hindi", "en-gb": "British English", "en-us": "American English", "en-au": "Australian English" };
const label = (v: SpeechSynthesisVoice) => `${v.name.replace(/^(Microsoft|Google) | Online| \(Natural\)| - .*$/g, "")} (${LANGUAGES[v.lang.replace("_", "-").toLowerCase()] ?? "English"})`;

/** Lets the customer choose the voice Genie speaks with. The choice is kept in this browser. */
export function VoiceSettings() {
  const { voice } = useGenieVoice();
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    const load = () => setVoices(window.speechSynthesis.getVoices().filter(canSpeak)); // Browsers load these late.
    load();
    window.speechSynthesis.addEventListener("voiceschanged", load);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", load);
  }, []);
  if (voices.length === 0) return null;
  const best = pickVoice(voices, "");
  return (
    <section className="connect" aria-labelledby="voice-title">
      <h2 id="voice-title">Genie&apos;s voice</h2>
      <p className="muted">These voices come from your browser. Microsoft Edge usually has the most natural Indian ones.</p>
      <div className="voice-choice">
        <select aria-label="Genie's voice" value={voices.some((v) => v.name === voice) ? voice : ""} onChange={(e) => { setVoice(e.target.value); speak(SAMPLE); }}>
          <option value="">Best available{best && `: ${label(best)}`}</option>
          {voices.map((v) => <option key={v.voiceURI} value={v.name}>{label(v)}</option>)}
        </select>
        <button type="button" className="secondary" onClick={() => speak(SAMPLE)}>Hear it</button>
      </div>
      <p className="muted">When you speak to Genie, your recording is sent to Groq to be turned into text. We don&apos;t keep it.</p>
    </section>
  );
}
