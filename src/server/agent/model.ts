import { createGoogle } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { APICallError, type LanguageModel } from "ai";
import { AppError } from "../errors";

type Model = Extract<LanguageModel, { specificationVersion: "v4" }>;

const google = (name: string): Model => createGoogle({ apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY })(name);
const groq = (name: string): Model => createGroq({ apiKey: process.env.GROQ_API_KEY, baseURL: process.env.GROQ_BASE_URL || undefined })(name);

/** Picks the AI model from whichever API key is set. */
export function genieModel(): Model {
  const { GOOGLE_GENERATIVE_AI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY: openrouter, GENIE_MODEL: model } = process.env;
  if (GOOGLE_GENERATIVE_AI_API_KEY) return google(model || "gemini-3.5-flash-lite");
  if (GROQ_API_KEY) return groq(model || "openai/gpt-oss-120b");
  if (openrouter && model) {
    return createOpenAICompatible({ name: "openrouter", baseURL: "https://openrouter.ai/api/v1", apiKey: openrouter, includeUsage: true })(model);
  }
  throw new AppError("GENIE_NOT_CONFIGURED", "Genie isn't connected to an AI model yet. Add an API key to .env and restart.", 503);
}

/** The chosen model, then others that the same keys allow. Free plans count each model separately. */
export function genieModelWithBackups(): Model {
  const { GOOGLE_GENERATIVE_AI_API_KEY, GROQ_API_KEY } = process.env;
  const first = genieModel();
  const others = [
    ...(GOOGLE_GENERATIVE_AI_API_KEY ? [google("gemini-3.1-flash-lite")] : []),
    ...(GROQ_API_KEY ? [groq("openai/gpt-oss-120b"), groq("openai/gpt-oss-20b")] : []),
  ].filter((m) => m.modelId !== first.modelId);
  return withBackups([first, ...others]);
}

/** Providers sometimes accept a request and never answer it. Short enough that a backup still fits in the reply's time limit. */
const SILENCE_MS = 8_000;
/** The model went silent, or broke off in the middle of its answer. */
export class UnfinishedAnswerError extends Error {}

/** Over its limit, overloaded, broken or silent: another model may still answer. */
const isBusy = (error: unknown) => error instanceof UnfinishedAnswerError
  || (APICallError.isInstance(error) && (error.statusCode === 429 || (error.statusCode ?? 0) >= 500));

type StreamOptions = Parameters<Model["doStream"]>[0];
type StreamResult = Awaited<ReturnType<Model["doStream"]>>;
type Part = StreamResult["stream"] extends ReadableStream<infer P> ? P : never;

/**
 * Waits for one whole answer, and throws if it breaks off or nothing arrives for a while. Genie's answers are a
 * sentence or two, so this costs a fraction of a second, and the customer never sees half of an abandoned one.
 */
export async function wholeAnswer(model: Model, options: StreamOptions, silenceMs: number): Promise<StreamResult> {
  const giveUp = new AbortController();
  const abortSignal = options.abortSignal ? AbortSignal.any([options.abortSignal, giveUp.signal]) : giveUp.signal;
  /** Not every provider stops when told to, so this doesn't wait for it. */
  const inTime = async <T>(work: PromiseLike<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const silence = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new UnfinishedAnswerError(`${model.modelId} was silent for ${silenceMs / 1000} seconds.`));
        giveUp.abort();
      }, silenceMs);
    });
    try { return await Promise.race([work, silence]); } finally { clearTimeout(timer); }
  };
  const result = await inTime(model.doStream({ ...options, abortSignal }));
  const reader = result.stream.getReader();
  const parts: Part[] = [];
  for (;;) {
    const { done, value } = await inTime(reader.read());
    if (done) break;
    if (value.type === "error") {
      giveUp.abort();
      throw new UnfinishedAnswerError(`${model.modelId} broke off: ${(value.error as Error | undefined)?.message ?? String(value.error)}`);
    }
    parts.push(value);
  }
  return { ...result, stream: new ReadableStream<Part>({ start(c) { parts.forEach((p) => c.enqueue(p)); c.close(); } }) };
}

/** Moves to the next model when one is busy, and stays there for the rest of the reply. Make a new one for each reply. */
export function withBackups(models: Model[], silenceMs = SILENCE_MS): Model {
  let current = 0;
  const attempt = async <T>(call: (model: Model, isLast: boolean) => PromiseLike<T>): Promise<T> => {
    for (;;) {
      try { return await call(models[current]!, current === models.length - 1); } catch (error) {
        if (!isBusy(error) || current === models.length - 1) throw error;
        console.warn(`${models[current]!.modelId} is busy or silent, so ${models[current + 1]!.modelId} takes over.`);
        current++;
      }
    }
  };
  const { specificationVersion, provider, modelId, supportedUrls } = models[0]!;
  return {
    specificationVersion, provider, modelId, supportedUrls,
    doGenerate: (options) => attempt((m) => m.doGenerate(options)),
    doStream: (options) => attempt((m, isLast) => (isLast ? m.doStream(options) : wholeAnswer(m, options, silenceMs))),
  };
}
