import { createGoogle } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import { AppError } from "../errors";

/** Picks the AI model from whichever API key is set. */
export function genieModel(): LanguageModel {
  const { GOOGLE_GENERATIVE_AI_API_KEY: google, GROQ_API_KEY: groq, OPENROUTER_API_KEY: openrouter, GENIE_MODEL: model } = process.env;
  if (google) return createGoogle({ apiKey: google })(model || "gemini-3.5-flash-lite");
  if (groq) return createGroq({ apiKey: groq, baseURL: process.env.GROQ_BASE_URL || undefined })(model || "openai/gpt-oss-120b");
  if (openrouter && model) {
    return createOpenAICompatible({ name: "openrouter", baseURL: "https://openrouter.ai/api/v1", apiKey: openrouter, includeUsage: true })(model);
  }
  throw new AppError("GENIE_NOT_CONFIGURED", "Genie isn't connected to an AI model yet. Add an API key to .env and restart.", 503);
}
