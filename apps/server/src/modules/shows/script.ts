/**
 * The script pass (show/1): templates write every line; one GPT-6.3 call per edition may rewrite the
 * presenters' lines in their own voice. Each rewritten line is checked on its own. It's rejected,
 * and the template kept, when it:
 *
 * - uses a number that isn't in its template or its facts;
 * - guesses a gender, adds quotation marks or invents a match minute;
 * - says a result before it's been shown (pre-result lines: no scorelines, no result words);
 * - runs much longer than the template, which would throw off the timing.
 *
 * Metered against the season's shows account, once: a retry reuses the stored output.
 */
import type { Db } from "@autosoccer/db";
import { z } from "zod";
import type { LlmClient } from "../agents/llm.ts";
import type { EditorialGate } from "../ledger/service.ts";
import { storyCost } from "../social/model-writer.ts";
import type { Line } from "./rundown.ts";

const GENDERED = /\b(he|she|him|her|his|hers|himself|herself)\b/i;
const QUOTES = /["“”«»]/;
const MINUTES = /\bminute\b|\d+(?:st|nd|rd|th)?\s*(?:min|mins|minutes)\b|\d+'/i;
const SCORELINE = /\b\d{1,2}\s*[–—-]\s*\d{1,2}\b/;
const RESULT_WORDS =
  /\b(won|win|wins|beat|beats|lost|lose|loses|defeat|defeated|drew|draw|draws|victory|winner|equali[sz]er|scored|goal|goals|clean sheet)\b/i;
const WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

const numbers = (s: string) => [
  ...(s.match(/\d+(?:\.\d+)?/g) ?? []).map((n) => String(Number(n))),
  ...(s.toLowerCase().match(new RegExp(`\\b(${Object.keys(WORDS).join("|")})\\b`, "g")) ?? []).map((w) =>
    String(WORDS[w]),
  ),
];

export function lineProblems(l: Line, text: string): string[] {
  const out: string[] = [];
  if (!text.trim()) return ["empty"];
  const known = new Set(numbers(`${l.text} ${l.facts.join(" ")}`));
  const unknown = [...new Set(numbers(text).filter((n) => !known.has(n)))];
  if (unknown.length) out.push(`numbers not in the facts: ${unknown.join(", ")}`);
  const g = text.match(GENDERED);
  if (g) out.push(`guesses a gender ('${g[1]}')`);
  if (QUOTES.test(text)) out.push("quotation marks");
  if (MINUTES.test(text)) out.push("a match minute");
  if (l.preResult && SCORELINE.test(text) && !SCORELINE.test(l.text))
    out.push("a scoreline before the result is shown");
  if (l.preResult && RESULT_WORDS.test(text) && !RESULT_WORDS.test(l.text)) out.push("a result before it's shown");
  if (text.length > l.text.length * 1.8 + 60) out.push("too long for its slot");
  return out;
}

const Rewrites = z.object({ lines: z.array(z.object({ id: z.string(), text: z.string() })) });

export interface ScriptResult {
  texts: Map<string, string>;
  model: string | null;
  costMicroUsd: number;
  rejected: number;
}

export async function polish(
  deps: { db: Db; llm: LlmClient; gate: EditorialGate },
  opts: {
    key: string;
    seasonId: string;
    /** agent_runs.agent_id: the league the show belongs to. */
    agentId: string;
    brief: string;
    speakers: Record<string, string>;
    lines: Line[];
    /** Max to spend on this call (micro-USD). */
    capMicroUsd: number;
  },
): Promise<ScriptResult> {
  const { db, llm, gate } = deps;
  const none: ScriptResult = { texts: new Map(), model: null, costMicroUsd: 0, rejected: 0 };
  if (!opts.lines.length) return none;
  await db`insert into agent_runs (agent_kind, agent_id, purpose, season_id, idempotency_key, status)
    values ('show', ${opts.agentId}, 'show', ${opts.seasonId}, ${opts.key}, 'queued') on conflict (idempotency_key) do nothing`;
  const [run] = await db<
    { id: string; status: string; output: z.infer<typeof Rewrites> | null; cost_micro_usd: string }[]
  >`
    update agent_runs set attempt = attempt + 1, started_at = coalesce(started_at, now()),
      status = case when status in ('succeeded', 'failed', 'skipped_budget') then status else 'running' end
    where idempotency_key = ${opts.key} returning id, status, output, cost_micro_usd::text`;
  const accept = (out: z.infer<typeof Rewrites>, cost: number): ScriptResult => {
    const byId = new Map(opts.lines.map((l) => [l.id, l]));
    const texts = new Map<string, string>();
    let rejected = 0;
    for (const r of out.lines) {
      const l = byId.get(r.id);
      if (!l) continue;
      if (lineProblems(l, r.text).length) rejected++;
      else texts.set(l.id, r.text.trim());
    }
    return { texts, model: llm.model, costMicroUsd: cost, rejected };
  };
  if (run!.status === "succeeded" && run!.output) return accept(run!.output, Number(run!.cost_micro_usd));
  if (run!.status === "failed" || run!.status === "skipped_budget") return none;

  const prompt = `${opts.brief}

Rewrite each line below in the speaker's voice. Keep every fact and number exactly; add none. Keep each line about the same length (it's read aloud on a timed programme). Don't reveal a result in a line marked BEFORE THE RESULT. No quotation marks, no match minutes, no gendered pronouns (use names or they/them).

${opts.lines
  .map(
    (l) =>
      `[${l.id}] ${opts.speakers[l.speaker] ?? l.speaker}${l.preResult ? " · BEFORE THE RESULT" : ""}\n${l.text}${l.facts.length ? `\nFacts: ${l.facts.join("; ")}` : ""}`,
  )
  .join("\n\n")}

Return every id with its rewritten text.`;
  const maxOut = Math.min(4000, 60 + opts.lines.reduce((n, l) => n + Math.ceil(l.text.length / 3) + 20, 0));
  const estimate = storyCost(Math.ceil(prompt.length / 3) + 300, maxOut);
  const finish = async (
    status: "succeeded" | "failed" | "skipped_budget",
    out: z.infer<typeof Rewrites> | null,
    input: number,
    output: number,
    error?: string,
  ) => {
    const cost = storyCost(input, output);
    if (input + output > 0)
      await gate.settle({
        seasonId: opts.seasonId,
        runId: run!.id,
        costMicroUsd: cost,
        provider: llm.provider,
        model: llm.model,
        inputTokens: input,
        outputTokens: output,
      });
    else await gate.release({ seasonId: opts.seasonId, runId: run!.id });
    await db`update agent_runs set status = ${status}, provider = ${llm.provider}, model = ${llm.model},
        output = ${out ? db.json(out as never) : null}, input_tokens = ${input}, output_tokens = ${output},
        cost_micro_usd = ${cost}, error = ${error ?? null}, finished_at = now()
      where id = ${run!.id}`;
    return cost;
  };
  if (
    estimate > opts.capMicroUsd ||
    !(await gate.reserve({ seasonId: opts.seasonId, runId: run!.id, estimateMicroUsd: estimate }))
  ) {
    await finish("skipped_budget", null, 0, 0, "shows budget");
    return none;
  }
  try {
    const res = await llm.complete({
      system: SYSTEM,
      prompt,
      schema: Rewrites,
      task: "show.script",
      context: { key: opts.key },
      maxTokens: maxOut,
    });
    const cost = await finish("succeeded", res.output, res.inputTokens, res.outputTokens);
    return accept(res.output, cost);
  } catch (e) {
    await finish("failed", null, 0, 0, (e as Error).message.slice(0, 200));
    return none;
  }
}

const SYSTEM = `You write the spoken lines for a fictional broadcast about an AI-managed soccer league. The matches are simulated and the facts come from the official record: never add a fact, a reason or a number that you weren't given. Presenters are fictional AI voices. Write natural spoken English, warm and specific, and never repeat the same phrasing from line to line.`;
