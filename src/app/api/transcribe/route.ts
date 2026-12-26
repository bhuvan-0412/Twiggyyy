import { DISHES } from "@/components/photos";
import { AppError } from "@/server/errors";
import { requireUser, respond } from "@/server/http";
import { useLimit } from "@/server/rate-limit";

export const maxDuration = 30;

const MAX_BYTES = 4_000_000; // Several minutes of speech, and under the hosting limit.
// The free plan counts each model separately, so the second one takes over when the first is used up.
const MODELS = ["whisper-large-v3", "whisper-large-v3-turbo"]; // Best at Hinglish first.

// Whisper copies the spelling and style of its hint: our dish names, and Hindi in English letters.
const HINTS = {
  en: `${DISHES.join(", ")}. Bhai, teekha, meetha, garam, thoda, zyada, sasta, nahi chahiye, ke andar, mangwa do, bhej do, cart.`,
  hi: "मुझे मसाला डोसा, पाव भाजी, पनीर बिरयानी, छोले भटूरे, पानी पूरी और गुलाब जामुन चाहिए। मूंगफली नहीं चाहिए।",
};

const HUNDREDS: Record<string, number> = { ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, che: 6, saat: 7, aath: 8, nau: 9 };
/** "Teenso ke andar" to "300 ke andar", so that a spoken budget is understood. "Do so" stays, because it is also English. */
const withNumbers = (text: string) => text.replace(/\b(ek|do|teen|chaa?r|paa?nch|chh?e|saat|aath|nau)(?: ?sau|so)\b(?! (?:pach|bees|tees|chaa?lis|saath|sattar|assi|nabbe))/gi, (_, n: string) => String(HUNDREDS[n.toLowerCase()]! * 100));

type Segment = { text: string; no_speech_prob: number };

/** Turns one spoken message into text. The recording is passed on to Groq and never stored by us. */
export const POST = (request: Request) => respond(async (db) => {
  const user = await requireUser(db, request);
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new AppError("NOT_SET_UP", "Better voice recognition isn't set up.", 503);
  const type = request.headers.get("content-type")?.split(";")[0] ?? "";
  if (!type.startsWith("audio/")) throw new AppError("INVALID_INPUT", "Send an audio recording.");
  if (Number(request.headers.get("content-length")) > MAX_BYTES) throw new AppError("TOO_LARGE", "This recording is too long.", 413);
  await useLimit(db, "chatPerMinute", `voice:${user.id}`);
  const audio = await request.arrayBuffer();
  if (audio.byteLength === 0 || audio.byteLength > MAX_BYTES) throw new AppError("TOO_LARGE", "This recording is empty or too long.", 413);

  const language = new URL(request.url).searchParams.get("language") === "hi-IN" ? "hi" : "en";
  for (const model of MODELS) {
    const form = new FormData();
    form.append("file", new Blob([audio], { type }), `speech.${type === "audio/mp4" ? "mp4" : type === "audio/ogg" ? "ogg" : type === "audio/wav" ? "wav" : "webm"}`);
    for (const [name, value] of Object.entries({ model, language, prompt: HINTS[language], temperature: "0", response_format: "verbose_json" })) form.append(name, value);
    const response = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST", headers: { Authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(6_000),
    }).catch(() => null);
    if (response?.ok) {
      const { segments = [] } = (await response.json()) as { segments?: Segment[] };
      // Whisper can make up words for silence, and marks them as probably not speech.
      return { text: withNumbers(segments.filter((s) => s.no_speech_prob < 0.6).map((s) => s.text.trim()).join(" ")) };
    }
    if (response?.status !== 429) break;
  }
  throw new AppError("VOICE_UNAVAILABLE", "Better voice recognition isn't available right now.", 503);
});
