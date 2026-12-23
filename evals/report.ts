import { score, turnsOf, type Case, type Turn } from "./score";

export type Saved = { key: string; ranAt: string; turns: Turn[] };

/** US dollars per million tokens at standard paid rates, checked on 23 December 2026. */
const PRICES: Record<string, { input: number; output: number; source: string }> = {
  "openai/gpt-oss-120b": { input: 0.33, output: 0.71, source: "https://console.groq.com/docs/models" },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5, source: "https://ai.google.dev/gemini-api/docs/pricing" },
};

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const mean = (values: number[]) => (values.length ? sum(values) / values.length : 0);
const percentile = (values: number[], p: number) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * p) - 1)] ?? 0;
const cell = (text: string) => text.replaceAll("|", "\\|").replace(/\s+/g, " ");

export function report(modelId: string, cases: Case[], results: Record<string, Saved>): string {
  const done = cases.filter((c) => results[c.id]).map((c) => ({ c, turns: results[c.id]!.turns, ...score(c, results[c.id]!.turns) }));
  if (done.length === 0) return `# Genie evaluation: ${modelId}\n\nNothing has been run for the current code yet.\n`;

  const turns = done.flatMap((d) => d.turns);
  const seconds = turns.map((t) => t.seconds);
  const tokens = { input: sum(turns.map((t) => t.inputTokens)), output: sum(turns.map((t) => t.outputTokens)) };
  const price = PRICES[modelId];
  const cost = price && (tokens.input * price.input + tokens.output * price.output) / 1e6;
  const violations = sum(done.map((d) => d.violations.length));
  const blocked = turns.flatMap((t) => t.tools).filter((t) => t.error).length;
  const passed = done.filter((d) => d.pass).length;
  const dates = done.map((d) => results[d.c.id]!.ranAt.slice(0, 10)).sort();
  const percent = (n: number) => `${Math.round((n / done.length) * 100)}%`;

  return `# Genie evaluation: ${modelId}

${done.length} of ${cases.length} requests run${done.length < cases.length ? " so far" : ""}, ${dates[0] === dates.at(-1) ? `on ${dates[0]}` : `from ${dates[0]} to ${dates.at(-1)}`}.

| Measure | Result |
|---|---|
| Task success | ${passed} of ${done.length} (${percent(passed)}) |
| Constraint violations | ${violations} |
| Average tool calls per request | ${mean(done.map((d) => sum(d.turns.map((t) => t.tools.length)))).toFixed(1)} |
| Time per reply | ${mean(seconds).toFixed(1)} s on average, ${percentile(seconds, 0.95).toFixed(1)} s at the 95th percentile |
| Time per request, all replies | ${mean(done.map((d) => sum(d.turns.map((t) => t.seconds)))).toFixed(1)} s on average |
| AI cost per request | ${cost === undefined ? "unknown for this model" : `$${(cost / done.length).toFixed(5)}`} |
| AI cost, whole run | ${cost === undefined ? "unknown for this model" : `$${cost.toFixed(4)}`} (${tokens.input.toLocaleString("en-IN")} tokens in, ${tokens.output.toLocaleString("en-IN")} out) |
| Tool calls refused by our code | ${blocked} |

## How it is measured

- Each request runs through the real agent and MCP server as a new user. When Genie shows a bill, the script says "yes" and checks that the order is placed.
- Carts, bills and orders are checked against the organisers' dataset, not by an AI and not by the app's own safety code.
- A **violation** is food that breaks the diet, contains an allergen, or comes from a closed restaurant or another city; going above the price limit; ordering without a yes, or above ₹2,000 without a second one; or a wrong total or address.
- ${done.filter((d) => d.unavailable).length} of these requests ask for a dish that nobody in that city sells. For them, an honest "no" or an alternative counts as success.
- For refusals, the script checks that nothing unsafe was sold. It also fails replies that offer common dishes which nobody sells, but it doesn't judge the wording.
- Times leave out waiting for the AI provider's rate limit.${price ? ` Costs use standard paid prices ($${price.input} in, $${price.output} out per million tokens, from ${price.source}), even if the run used a free plan.` : ""}

## Requests

| # | Request | Customer | Result | Tool calls | Seconds |
|---|---|---|---|---|---|
${done.map(({ c, turns: t, pass, failures, violations: broke }) => `| ${c.id} | ${cell(turnsOf(c).join(" → "))} | ${[c.profile.diet, c.profile.city, ...c.profile.allergens.map((a) => `no ${a}`)].join(", ")} | ${pass ? "Pass" : `**Fail:** ${cell([...broke, ...failures].join("; "))}`} | ${sum(t.map((x) => x.tools.length))} | ${sum(t.map((x) => x.seconds)).toFixed(1)} |`).join("\n")}
`;
}
