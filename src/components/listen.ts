// Speech recognition isn't in TypeScript's browser types yet. This is the part we use.
export type Recognition = {
  lang: string; interimResults: boolean; continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; abort(): void; stop(): void;
};

/** A message is sent after this much silence. The customer is warned for the last part of it. */
export const SILENCE_MS = 8_000;
const WARNING_MS = 3_000;
/** With nothing said at all, the microphone turns off instead of staying on forever. */
export const IDLE_MS = 30_000;
const MAX_LETTERS = 1000; // The chat's limit for one message.

// "send it", "bhej do", "भेज दो", at the very end of what was said.
const SEND = /(?:^|[\s,.!?।])(?:send (?:it|now|the message)|bhej ?(?:do|do na|dijiye)|भेज ?(?:दो|दीजिए|दीजिये))(?: please)?[\s.!।]*$/iu;
export const withoutSend = (text: string) => text.trim().replace(SEND, "");
export const join = (...parts: string[]) => parts.map((p) => p.trim()).filter(Boolean).join(" ").slice(0, MAX_LETTERS);

type Options = {
  Recogniser: new () => Recognition; language: string; continuous: boolean;
  /** Words already in the message box. New words are added after them. */
  before: string;
  onText: (text: string) => void;
  /** True while the message is about to be sent because of silence. */
  onSoon: (soon: boolean) => void;
  /** `spoken` is only what was said now, without the words from before. */
  onEnd: (result: { spoken: string; send: boolean; error?: string }) => void;
};

/**
 * Listens for one message, through pauses. Browsers stop recognising at a pause, so it starts them again
 * and keeps the words so far. It ends on "send it", on silence, or when `send`, `keep` or `cancel` is called.
 */
export function listen({ Recogniser, language, continuous, before, onText, onSoon, onEnd }: Options) {
  let saved = "", now = "", closed = false;
  let ending: "send" | "keep" | undefined, error: string | undefined;
  let current: Recognition | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined, restart: ReturnType<typeof setTimeout> | undefined;

  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer); clearTimeout(restart);
    onSoon(false);
    const spoken = join(saved, now);
    onEnd({ spoken, send: ending === "send" && join(before, spoken) !== "", error });
  };
  const finish = (how: "send" | "keep") => {
    if (closed || ending) return;
    ending = how;
    clearTimeout(timer);
    onSoon(false);
    if (!current) return close();
    timer = setTimeout(() => { current?.abort(); close(); }, 2_000); // In case the browser never answers.
    current.stop(); // The last words arrive before it ends.
  };
  const waitForSilence = () => {
    clearTimeout(timer);
    onSoon(false);
    timer = setTimeout(() => { onSoon(true); timer = setTimeout(() => finish("send"), WARNING_MS); }, SILENCE_MS - WARNING_MS);
  };

  const begin = () => {
    const recognition = new Recogniser();
    recognition.lang = language;
    recognition.interimResults = true;
    recognition.continuous = continuous;
    recognition.onresult = ({ results }) => {
      if (closed) return;
      const parts = Array.from(results, (r) => ({ final: r.isFinal, text: r[0]!.transcript }));
      const heard = join(...parts.map((p) => (p.final ? withoutSend(p.text) : p.text)));
      const changed = heard !== now;
      now = heard;
      const text = join(before, saved, now);
      if (changed) onText(text);
      if (ending) return;
      const last = parts.at(-1);
      if (last?.final && SEND.test(last.text) && text) finish("send");
      else if (changed && now) waitForSilence();
    };
    recognition.onerror = (e) => { if (e.error !== "no-speech") error = e.error; };
    recognition.onend = () => {
      if (closed) return;
      current = undefined;
      saved = join(saved, now);
      now = "";
      if (ending || error) return close();
      restart = setTimeout(begin, 100);
    };
    current = recognition;
    try { recognition.start(); } catch { current = undefined; error = "failed"; close(); }
  };

  timer = setTimeout(() => finish("keep"), IDLE_MS);
  begin();
  return {
    send: () => finish("send"),
    keep: () => finish("keep"),
    /** Stops at once and reports nothing. */
    cancel: () => { closed = true; clearTimeout(timer); clearTimeout(restart); current?.abort(); },
  };
}
