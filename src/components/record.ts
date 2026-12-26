import { isPlainYes } from "@/server/agent/approval";
import { withoutSend } from "./listen";

let available = true; // False once the server says it has no key, so nothing is recorded for nothing.

/** Records alongside the browser's own recognition. Undefined where that can't be done. */
export async function startRecording() {
  // Android lets only one of the two use the microphone.
  if (!available || /Android/i.test(navigator.userAgent) || typeof MediaRecorder === "undefined" || !navigator.mediaDevices) return undefined;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const release = () => stream.getTracks().forEach((t) => t.stop());
  try {
    const recorder = new MediaRecorder(stream, { audioBitsPerSecond: 32_000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    recorder.start();
    return {
      cancel: () => { if (recorder.state !== "inactive") recorder.stop(); release(); },
      finish: () => new Promise<Blob>((resolve) => {
        const done = () => { release(); resolve(new Blob(chunks, { type: recorder.mimeType })); };
        if (recorder.state === "inactive") return done();
        recorder.onstop = done;
        recorder.stop();
      }),
    };
  } catch { release(); return undefined; }
}
export type Recording = NonNullable<Awaited<ReturnType<typeof startRecording>>>;

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** Whisper's words, unless they can't be trusted. A made-up "yes" would place an order, so only the browser can hear one. */
export function better(browser: string, whisper: string): string {
  const text = withoutSend(whisper);
  if (!text || isPlainYes(text)) return browser;
  const heard = words(browser), now = words(text);
  return now > heard * 3 + 8 || now * 3 < heard ? browser : text;
}

/** The final words of a message. Falls back to what the browser heard. */
export async function transcribe(recording: Recording, browser: string, language: string): Promise<string> {
  // A short yes is already right, and shouldn't wait.
  if (!browser || isPlainYes(browser)) { recording.cancel(); return browser; }
  const audio = await recording.finish();
  try {
    const response = await fetch(`/api/transcribe?language=${language}`, {
      method: "POST", headers: { "Content-Type": audio.type || "audio/webm" }, body: audio, signal: AbortSignal.timeout(7_000),
    });
    const data = (await response.json()) as { text?: string; error?: { code: string } };
    if (data.error?.code === "NOT_SET_UP") available = false;
    return better(browser, data.text ?? "");
  } catch { return browser; }
}
