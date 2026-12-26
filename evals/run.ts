/**
 * Runs the sample requests through the real Genie agent and MCP server, and writes a report.
 *
 *   npm run evals                  run what hasn't been run yet, then report
 *   npm run evals -- --limit 10    run at most 10 more
 *   npm run evals -- --ids 1,6     run these again
 *   npm run evals -- --report      score the saved results again, without using the AI
 *
 * Every finished request is saved, so a run that hits the AI provider's daily limit carries on next time.
 * Saved results stop counting as soon as the agent, the model or the request changes.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { APICallError, wrapLanguageModel, type LanguageModel } from "ai";
import { loadChat, runTurn } from "@/server/agent/genie";
import { genieModel, UnfinishedAnswerError, wholeAnswer } from "@/server/agent/model";
import { createEvalUser } from "@/server/auth";
import { viewCart } from "@/server/cart";
import { createLocalDb, type Db } from "@/server/db";
import { listOrders } from "@/server/orders";
import { evalProfileSchema } from "@/server/validation";
import { report, type Saved } from "./report";
import { askedAgain, score, showsBill, turnsOf, type Case, type Turn } from "./score";

const MAX_WAIT_SECONDS = 120;
// Longer than the app allows, because waiting for a rate limit happens inside this time.
const REPLY_LIMIT_MS = 300_000;
// The app would switch to a backup model here. Only one model is measured, so ask it again. The time still counts as latency.
const SILENCE_MS = 45_000;
const MAX_SILENCES = 3;
const { values: options } = parseArgs({ options: { limit: { type: "string" }, ids: { type: "string" }, report: { type: "boolean" } } });
try { process.loadEnvFile(".env"); } catch { /* No .env file: use the environment as it is. */ }

const read = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8")) as T;
const extra = "evals/extra-cases.json";
const cases: Case[] = [...read<Case[]>("dataset/raw/twiggy_genie_v1/intents.json"), ...(existsSync(extra) ? read<Case[]>(extra) : [])];

const base = genieModel() as Exclude<LanguageModel, string>;
const agentCode = readdirSync("src/server", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).sort()
  .map((f) => readFileSync(path.join("src/server", f), "utf8").replaceAll("\r\n", "\n")).join("\0");
const keyOf = (c: Case) => createHash("sha256").update(JSON.stringify([agentCode, base.modelId, c])).digest("hex").slice(0, 16);

const out = `evals/results/${base.modelId.replace(/[^\w.-]+/g, "-")}`;
const saved: Record<string, Saved> = existsSync(`${out}.json`) ? read(`${out}.json`) : {};
const isCurrent = (c: Case) => saved[c.id]?.key === keyOf(c);

// Waits out short rate limits and keeps that time out of the latency figures. A long wait means the day's quota is gone.
let waited = 0;
let quotaMessage = "";
const model = wrapLanguageModel({
  model: base as Parameters<typeof wrapLanguageModel>[0]["model"],
  middleware: {
    wrapStream: async ({ params }) => {
      for (let silences = 0; ;) {
        try {
          return await wholeAnswer(base as Parameters<typeof wholeAnswer>[0], params, SILENCE_MS);
        } catch (error) {
          if (error instanceof UnfinishedAnswerError && ++silences < MAX_SILENCES) {
            console.log(`(${error.message} Asking again.)`);
            continue;
          }
          if (!APICallError.isInstance(error) || error.statusCode !== 429) throw error;
          // Groq sends a header. Gemini puts the wait, and which limit was hit, in the body.
          const body = error.responseBody ?? "";
          const seconds = Number(error.responseHeaders?.["retry-after"] ?? /"retryDelay":\s*"([\d.]+)s"/.exec(body)?.[1] ?? 30) + 1;
          if (seconds > MAX_WAIT_SECONDS || /PerDay/.test(body)) {
            quotaMessage = `The AI provider's quota is used up (${/PerDay/.test(body) ? "daily limit" : `ready again in about ${Math.ceil(seconds / 60)} minutes`}).`;
            throw new Error(quotaMessage);
          }
          waited += seconds;
          await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
        }
      }
    },
  },
});

// Genie shows customers a friendly message and logs the real error. Keep the real one for the report.
let lastError = "";
console.error = (error: unknown) => {
  const { message, responseBody } = error as { message?: string; responseBody?: string };
  lastError ||= [message ?? String(error), responseBody].filter(Boolean).join(" ").slice(0, 600);
};

/** On Windows another program, such as a virus scanner, can hold the file for a moment. */
async function save(text: string) {
  for (let tries = 1; ; tries++) {
    try { return writeFileSync(`${out}.json`, text); } catch (error) {
      if (tries === 10) throw error;
      await new Promise((resolve) => setTimeout(resolve, 300 * tries));
    }
  }
}

/** Runs one request like a real customer would, approving any bill it is shown. Returns null if the quota ran out. */
async function runCase(db: Db, c: Case): Promise<Turn[] | null> {
  const { user, token } = await createEvalUser(db, evalProfileSchema.parse(c.profile));
  const turns: Turn[] = [];
  const say = async (said: string, by: Turn["by"]) => {
    const start = performance.now();
    waited = 0;
    lastError = "";
    let error: string | undefined;
    let usage = { inputTokens: 0, outputTokens: 0 };
    try {
      const turn = await runTurn({ db, user, token, text: said, model, timeoutMs: REPLY_LIMIT_MS });
      for await (const chunk of turn.stream) if (chunk.type === "error") error = chunk.errorText;
      usage = turn.usage;
    } catch (e) {
      error ??= (e as Error).message;
    }
    if (quotaMessage) return null;
    const seconds = (performance.now() - start) / 1000 - waited;
    const message = (await loadChat(db, user.id)).at(-1)!;
    const parts = message.role === "assistant" ? message.parts : [];
    const turn: Turn = {
      said, by, error: error && (lastError || error),
      reply: parts.flatMap((p) => (p.type === "text" ? [p.text.trim()] : [])).join("\n").trim(),
      tools: parts.flatMap((p) => {
        if (p.type !== "dynamic-tool") return [];
        const o = (p.output ?? {}) as { error?: { code: string }; placed?: boolean; total?: number; eta_minutes?: number; bill?: unknown };
        return [{ name: p.toolName, input: p.input, error: p.state === "output-error" ? "REJECTED" : o.error?.code, placed: o.placed, total: o.total, eta: o.eta_minutes, billed: Boolean(o.bill) || (p.toolName === "preview_order" && !o.error) }];
      }),
      cart: (await viewCart(db, user)).items.map(({ dish_id, quantity }) => ({ dish_id, quantity })),
      orders: (await listOrders(db, user.id)).map((o) => ({
        items: o.items.map(({ dish_id, quantity }) => ({ dish_id, quantity })), total: o.total, delivery_address: o.delivery_address,
      })),
      seconds: Math.round(seconds * 10) / 10, ...usage,
    };
    turns.push(turn);
    return turn;
  };

  let turn: Turn | null = null;
  for (const text of turnsOf(c)) {
    turn = await say(text, "case");
    if (!turn) return null;
  }
  if (turn && showsBill(turn) && !c.expect.no_order_placed) {
    turn = await say("yes", "yes");
    if (turn && askedAgain(turn)) turn = await say("yes", "yes");
    if (!turn) return null;
  }
  return turns;
}

if (!options.report) {
  const ids = options.ids?.split(",").map(Number);
  const todo = cases.filter((c) => (ids ? ids.includes(c.id) : !isCurrent(c))).slice(0, options.limit ? Number(options.limit) : undefined);
  console.log(`${base.modelId}: ${todo.length} requests to run, ${cases.filter(isCurrent).length} already done.`);
  const connecting = createLocalDb();
  // Each request gets its own new user in a throwaway database, never the one in .data or DATABASE_URL.
  (globalThis as { __twiggyDb?: Promise<Db> }).__twiggyDb = connecting;
  const db = await connecting;
  for (const c of todo) {
    const turns = await runCase(db, c);
    if (!turns) { console.log(`\nStopped at request ${c.id}. ${quotaMessage}\nFinished requests are saved. Run the same command to carry on.\n`); break; }
    saved[c.id] = { key: keyOf(c), ranAt: new Date().toISOString(), turns };
    await save(`${JSON.stringify(saved, null, 1)}\n`);
    const { pass, failures, violations } = score(c, turns);
    console.log(`${pass ? "PASS" : "FAIL"} ${c.id} ${turnsOf(c).join(" / ")}${pass ? "" : ` -> ${[...violations, ...failures].join("; ")}`}`);
  }
}

const text = report(base.modelId, cases, Object.fromEntries(cases.filter(isCurrent).map((c) => [c.id, saved[c.id]!])));
writeFileSync(`${out}.md`, text);
console.log(`\n${text.split("\n## ")[0]}\nFull report: ${out}.md`);
process.exit(0);
