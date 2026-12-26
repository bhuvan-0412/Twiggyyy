import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDLE_MS, SILENCE_MS, listen, type Recognition } from "@/components/listen";
import { better } from "@/components/record";
import { numbersInWords, pickVoice, sentences, spokenBill } from "@/components/speak";
import { POST as evalToken } from "@/app/api/eval/token/route";
import { POST as transcribe } from "@/app/api/transcribe/route";
import { createLocalDb } from "@/server/db";

/** Stands in for the browser: the test decides what is heard and when the browser gives up. */
class FakeRecognition implements Recognition {
  static all: FakeRecognition[] = [];
  static get now() { return FakeRecognition.all.at(-1)!; }
  lang = ""; interimResults = false; continuous = false;
  onresult: Recognition["onresult"] = null; onerror: Recognition["onerror"] = null; onend: Recognition["onend"] = null;
  aborted = false;
  private results: (ArrayLike<{ transcript: string }> & { isFinal: boolean })[] = [];
  constructor() { FakeRecognition.all.push(this); }
  start() {}
  stop() { this.onend?.(); }
  abort() { this.aborted = true; }
  hear(transcript: string, isFinal = true) {
    if (this.results.at(-1)?.isFinal === false) this.results.pop();
    this.results.push(Object.assign([{ transcript }], { isFinal }));
    this.onresult?.({ results: this.results });
  }
  fail(error: string) { this.onerror?.({ error }); this.onend?.(); }
}

const onText = vi.fn(), onSoon = vi.fn(), onEnd = vi.fn();
const begin = (before = "") => listen({ Recogniser: FakeRecognition, language: "en-IN", continuous: true, before, onText, onSoon, onEnd });
beforeEach(() => { vi.useFakeTimers(); FakeRecognition.all = []; vi.clearAllMocks(); });
afterEach(() => { vi.useRealTimers(); });

describe("listening", () => {
  it("keeps going when the browser stops at a pause, and keeps the words", () => {
    begin();
    FakeRecognition.now.hear("one masala dosa");
    FakeRecognition.now.onend?.();
    vi.advanceTimersByTime(SILENCE_MS - 1000);
    expect(onEnd).not.toHaveBeenCalled();
    expect(FakeRecognition.all).toHaveLength(2);
    FakeRecognition.now.hear("and a lassi");
    vi.advanceTimersByTime(SILENCE_MS - 1);
    expect(onEnd).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onEnd).toHaveBeenCalledExactlyOnceWith({ spoken: "one masala dosa and a lassi", send: true, error: undefined });
  });

  it("warns before sending, and stops warning when more is said", () => {
    begin();
    FakeRecognition.now.hear("one dosa");
    vi.advanceTimersByTime(SILENCE_MS - 2000);
    expect(onSoon).toHaveBeenLastCalledWith(true);
    FakeRecognition.now.hear("and", false);
    expect(onSoon).toHaveBeenLastCalledWith(false);
  });

  it.each(["one dosa send it", "one dosa. Send it please.", "one dosa bhej do", "one dosa भेज दो"])("sends at once on: %s", (said) => {
    begin();
    FakeRecognition.now.hear(said);
    expect(onEnd).toHaveBeenCalledExactlyOnceWith({ spoken: expect.stringMatching(/^one dosa\.?$/), send: true, error: undefined });
  });

  it("does not take part of a sentence as the word to send", () => {
    begin();
    FakeRecognition.now.hear("send it to my office address");
    FakeRecognition.now.hear("one dosa send it", false); // Not finished yet.
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("ignores \"send it\" when there is nothing to send", () => {
    begin();
    FakeRecognition.now.hear("send it");
    expect(onEnd).not.toHaveBeenCalled();
    FakeRecognition.now.hear("one dosa");
    expect(onText).toHaveBeenLastCalledWith("one dosa");
  });

  it("adds to words already in the box, and never sends those by itself", () => {
    begin("one dosa");
    vi.advanceTimersByTime(IDLE_MS);
    expect(onEnd).toHaveBeenCalledExactlyOnceWith({ spoken: "", send: false, error: undefined });
    begin("one dosa");
    FakeRecognition.now.hear("and a lassi");
    expect(onText).toHaveBeenLastCalledWith("one dosa and a lassi");
  });

  it("keeps the words without sending them when the microphone is tapped", () => {
    const session = begin();
    FakeRecognition.now.hear("one dosa", false);
    session.keep();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith({ spoken: "one dosa", send: false, error: undefined });
  });

  it("treats silence as thinking, but stops with the words kept on a real problem", () => {
    begin();
    FakeRecognition.now.fail("no-speech");
    vi.advanceTimersByTime(200);
    expect(FakeRecognition.all).toHaveLength(2);
    FakeRecognition.now.hear("one dosa");
    FakeRecognition.now.fail("network");
    expect(onEnd).toHaveBeenCalledExactlyOnceWith({ spoken: "one dosa", send: false, error: "network" });
  });

  it("reports nothing after it is cancelled", () => {
    const session = begin();
    FakeRecognition.now.hear("one dosa");
    session.cancel();
    FakeRecognition.now.onend?.();
    vi.advanceTimersByTime(IDLE_MS * 2);
    expect(FakeRecognition.now.aborted).toBe(true);
    expect(onEnd).not.toHaveBeenCalled();
    expect(FakeRecognition.all).toHaveLength(1);
  });
});

describe("speaking", () => {
  it("splits a reply into sentences without breaking numbers", () => {
    expect(sentences("Rated 4.5 stars. 1 Dosa: ₹1,272. Shall I place the order?")).toEqual(["Rated 4.5 stars.", "1 Dosa: 1,272 rupees.", "Shall I place the order?"]);
    expect(sentences("ऑर्डर हो गया। धन्यवाद")).toEqual(["ऑर्डर हो गया।", "धन्यवाद"]);
    expect(sentences("")).toEqual([]);
  });
});

describe("choosing the better words", () => {
  it("takes Whisper's spelling, without the words that send the message", () => {
    expect(better("I want pavaji", "I want pav bhaji. Send it.")).toBe("I want pav bhaji.");
  });
  it("never lets Whisper make up a yes, because that would place an order", () => {
    expect(better("yellow dal", "Yes.")).toBe("yellow dal");
  });
  it("keeps the browser's words when Whisper's are empty or a very different length", () => {
    expect(better("one dosa", "")).toBe("one dosa");
    expect(better("one dosa", "thank you ".repeat(20))).toBe("one dosa");
    expect(better("remove the dosa from my cart and add a pav bhaji", "Thanks.")).toContain("pav bhaji");
  });
});

describe("Genie's voice", () => {
  const david = { name: "Microsoft David - English (United States)", lang: "en-US" }, hindi = { name: "Google हिन्दी", lang: "hi-IN" };
  const british = { name: "Google UK English Female", lang: "en-GB" }, neerja = { name: "Microsoft Neerja Online (Natural)", lang: "en-IN" };
  it("prefers an Indian voice, and reads Hindi only with a Hindi one", () => {
    expect(pickVoice([david, british, hindi], "One dosa")).toBe(hindi);
    expect(pickVoice([david, hindi, neerja], "One dosa")).toBe(neerja);
    expect(pickVoice([david, neerja, hindi], "एक डोसा", neerja.name)).toBe(hindi);
    expect(pickVoice([david, neerja], "एक डोसा")).toBeUndefined();
  });
  it("uses the voice the customer chose", () => {
    expect(pickVoice([david, neerja, hindi], "One dosa", david.name)).toBe(david);
  });
  it("puts numbers in words", () => {
    expect(numbersInWords("2 Dosa: 1,272 rupees in 21 min")).toBe("two Dosa: one thousand two hundred seventy two rupees in twenty one min");
    expect(numbersInWords("100 or 40 or 1,00,005")).toBe("one hundred or forty or one lakh five");
  });
  it("says the bill once, and keeps every warning", () => {
    const bill = { restaurant: "Sweet Corner 85", items: [{ name: "Masala Dosa (Regular)", quantity: 1 }], total: 272 };
    expect(spokenBill("I added a Masala Dosa from Sweet Corner 85, which fits your budget. Shall I place the order?", bill)).toBe("1 Masala Dosa from Sweet Corner 85: ₹272. Shall I place the order?");
    const warned = spokenBill("Masala Dosa is added. I can't check for sesame, because restaurants don't list it with us. This order doesn't include Pav Bhaji. Shall I place the order?", bill);
    expect(warned).toBe("I can't check for sesame, because restaurants don't list it with us. This order doesn't include Pav Bhaji. 1 Masala Dosa from Sweet Corner 85: ₹272. Shall I place the order?");
  });
});

describe("POST /api/transcribe", () => {
  let token = "";
  beforeEach(async () => {
    vi.useRealTimers();
    (globalThis as { __twiggyDb?: unknown }).__twiggyDb ??= createLocalDb();
    vi.stubEnv("GROQ_API_KEY", "test-key");
    token ||= ((await (await evalToken(new Request("http://localhost/api/eval/token", { method: "POST", body: JSON.stringify({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 }) }))).json()) as { token: string }).token;
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  const post = (headers: object = {}, body: BodyInit = new Uint8Array(10)) => transcribe(new Request("http://localhost/api/transcribe?language=en-IN", {
    method: "POST", headers: { "Content-Type": "audio/webm;codecs=opus", Authorization: `Bearer ${token}`, ...headers }, body }));
  const says = (...segments: [string, number][]) => Response.json({ segments: segments.map(([text, no_speech_prob]) => ({ text, no_speech_prob })) });

  it("drops words made up for silence and writes budgets as numbers", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => says([" Teenso ke andar kuch do.", 0.01], [" Thank you.", 0.9])));
    expect(await (await post()).json()).toEqual({ text: "300 ke andar kuch do." });
  });
  it("tries the second model when the first is used up", async () => {
    const fetched = vi.fn().mockResolvedValueOnce(new Response("", { status: 429 })).mockResolvedValueOnce(says(["Pav bhaji", 0]));
    vi.stubGlobal("fetch", fetched);
    expect(await (await post()).json()).toEqual({ text: "Pav bhaji" });
    expect(fetched).toHaveBeenCalledTimes(2);
  });
  it("refuses strangers, other files and long recordings without calling Groq", async () => {
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    expect((await post({ Authorization: "Bearer wrong" })).status).toBe(401);
    expect((await post({ "Content-Type": "text/plain" })).status).toBe(400);
    expect((await post({}, new Uint8Array(4_000_001))).status).toBe(413);
    vi.stubEnv("GROQ_API_KEY", "");
    expect((await post()).status).toBe(503);
    expect(fetched).not.toHaveBeenCalled();
  });
});
