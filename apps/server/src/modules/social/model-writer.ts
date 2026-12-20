/**
 * The voices' model writer (story/1, #204): each post is written by a model in the speaker's own
 * voice, from the same facts and brief as the template writer, and published only if it passes the
 * same checks (social/validate.ts). Metered against the season's stories account (one club's budget).
 *
 * - One call per post, plus at most one repair turn when the draft fails the checks.
 * - Retries are free: a run that already succeeded returns its stored draft without a new call.
 * - Whenever the model can't be used (no budget, a provider failure, a draft that still fails the
 *   checks), the template writer writes the post instead, and the post says so. Nothing waits on
 *   the model and nothing about a match depends on it.
 *
 * No calls happen outside jobs: the scheduler only enqueues a round (stories.round).
 */
import type { PostDraft as Draft, EditorialFacts, PostFormat, PostLabel } from "@autosoccer/contracts";
import { PostDraft } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import type { LlmClient } from "../agents/llm.ts";
import { type EditorialGate, storiesGate } from "../ledger/service.ts";
import { llmForModel } from "../models/gateway.ts";
import type { ModelSpec } from "../models/registry.ts";
import { checkPost } from "./validate.ts";
import { offlineDraft, type WriteSpec } from "./writer.ts";

/** GPT-6.3 (OpenAI's only 6.3 model, gpt-6.3-astra), direct. Prices: developers.openai.com/api/docs/pricing, 2026-12-20. */
export const STORY_MODEL: ModelSpec = {
  slug: "openai/gpt-6.3-astra",
  provider: "openai",
  apiModelId: "gpt-6.3-astra",
  openRouterId: null,
  route: "direct",
  pinning: "unknown",
  structuredOutput: "json_schema",
  tools: true,
  contextWindow: 1_050_000,
  price: { input: 8, output: 40, source: "first-party" },
  status: "reserve",
  sources: ["https://developers.openai.com/api/docs/models/gpt-6.3-astra"],
  notes: "The voices' writer (story/1), not a manager model.",
  verifiedAt: "2026-12-20",
} as ModelSpec;

export const STORY_MAX_OUTPUT = 1_200;
export const storyCost = (input: number, output: number) =>
  Math.ceil(input * STORY_MODEL.price.input + output * STORY_MODEL.price.output);

export interface WriteContext {
  seasonId: string;
  outlet: { id: string; name: string; kind: string };
  /** The outlet's brief (media/1 profile) and its host's voice (persona/1), if any. */
  profile: { tagline: string; format: { name: string; description: string }; motive: string; stance: string } | null;
  host: { name: string; voiceNote: string | null; style: string | null; temperament: number | null } | null;
  format: PostFormat;
  label: PostLabel;
  knowledge: EditorialFacts;
  upcoming?: string[];
  /** The outlet's latest posts, so it doesn't repeat itself. */
  recent: Array<{ title: string; body: string }>;
  /** Fan lore about the clubs involved (lore/1): nicknames and running jokes a voice may use. */
  lore?: string[];
}

export interface WriteResult {
  draft: Draft;
  writer: { kind: "offline" | "model"; model: string | null };
  costMicroUsd: number;
  /** Why the template writer stepped in, if it did. */
  fallback?: string;
}

export interface StoryWriter {
  write(spec: WriteSpec, ctx: WriteContext): Promise<WriteResult>;
}

export const offlineWriter: StoryWriter = {
  write: async (spec) => ({ draft: offlineDraft(spec), writer: { kind: "offline", model: null }, costMicroUsd: 0 }),
};

/** What each role is for: the brief behind the template, in words a writer can use. */
const BRIEF: Record<WriteSpec["role"], string> = {
  critic:
    "React as the club's fan channel to the club's leading scorer not starting. You're frustrated, you don't know why it happened, and you say so; you predict (hedged) that they start the next match.",
  defender:
    "Speak as the supporter group, backing the player who started instead and the squad. Patient and loyal; urge judging the season, not one match.",
  analyst:
    "As the tactics creator, look past the selection argument to the setup: the formation, the plan and the match numbers you were given.",
  "critic-again":
    "The fan channel again: the leading scorer missed out a second match running. Revisit your earlier call honestly.",
  "revisit-right":
    "The fan channel revisits its earlier call, which the record now shows was right: the player started again. Don't gloat beyond what happened.",
  "revisit-wrong":
    "The fan channel revisits its earlier call, which the record shows was wrong: the player still didn't start. Own it plainly.",
  "round-thread":
    "The league watchalong's full-time thread: run through this round's results with energy, one line or two each.",
  "cult-hero":
    "As the club's fan channel, adopt a cult hero: a player who isn't the top scorer but keeps scoring winning goals. Give them the nickname from the outline, exactly as written, and make it stick. Joyful, a little over the top.",
  "running-joke":
    "As the league's satire voice, riff on a club's recorded run using the running joke's name from the outline, exactly as written. Affectionate mockery of the run, never of a person; clearly satire.",
  "running-joke-ends":
    "As the league's satire voice, mark the end of a running joke (named in the outline) now that the record has ended the run. Mock-mournful, warm, clearly satire.",
  insider:
    "As the league's transfer insider, break down a completed move that's now on record: what it is, and (as opinion) what it could mean for both clubs. Never imply sources or private details.",
  signing:
    "As the buying club's fan channel, react to the new signing on record. Excited but honest that you'll judge them on the pitch.",
  "finance-watch":
    "As the finance creator, explain a recorded change in a club's finances (a loan or an administration) in plain words, and what the league's rules mean for it, as opinion.",
  worry:
    "As the club's patient supporter group, respond to news about the club's finances: calm, loyal, no blame, no speculation.",
  prospect:
    "As the tactics creator, on a day without league football, profile a young player whose season is on record (say which season). Interested, not hype; no predictions stated as certain.",
  retrospective:
    "As the league podcast host, on a day without league football, look back at a call a voice made that the record proved wrong. Fair, a little wry, never cruel; the original post stays up.",
  pundit:
    "You're a former player of this club, hosting the league podcast. Comment on your old club's selection talking point with the perspective of someone who played there, citing your seasons there.",
};

const SYSTEM = `You write short posts for fictional voices around an AI-managed soccer league: fan channels, supporter groups, creators, podcast hosts. Each voice has its own brief and way of speaking.

Rules you must follow:
- Every factual statement (results, scorelines, who started, goals, numbers, tactics) must come from the facts you're given, and each one must be cited by its fact id in citations. Cite only ids you were given.
- Never invent reasons, quotes, conversations, injuries, private incidents, training-ground events or anything the facts don't say. Nobody was interviewed: use no quotation marks at all.
- Never mention match minutes, scorelines that aren't in the facts, or AI model names. No links, hashtags, handles or emoji.
- Nothing on record says how anyone identifies: never use gendered pronouns (he, she, him, her, his, hers) for anyone. Use their name, or they/them.
- Every number you write, in digits or words, must appear in the facts. No jokes with made-up numbers.
- Opinion is welcome, in the voice's own words, as long as it reads as opinion. A prediction about an unplayed match must be hedged (reckon, could, might, expect).
- 1–4 short paragraphs separated by blank lines; a punchy title under 90 characters.
- Sound like this voice, not like the template outline: vary structure, openings and phrasing, and don't repeat the voice's recent posts.`;

function promptFor(spec: WriteSpec, ctx: WriteContext, outline: Draft): string {
  const facts = ctx.knowledge.facts.map((f) => `- ${f.id}: ${f.statement}`).join("\n");
  const host = ctx.host
    ? `Host: ${ctx.host.name}${ctx.host.style ? `, ${ctx.host.style}` : ""}${ctx.host.voiceNote ? `. Tone reference (never quote it): ${ctx.host.voiceNote}` : ""}`
    : "No named host: write as the outlet.";
  const recent = ctx.recent.length
    ? ctx.recent.map((r) => `- ${r.title}: ${r.body.split("\n")[0]!.slice(0, 160)}`).join("\n")
    : "(none yet)";
  return `## Voice
${ctx.outlet.name} (${ctx.outlet.kind}${ctx.profile ? `: ${ctx.profile.tagline}` : ""})
${ctx.profile ? `Format: ${ctx.profile.format.name}. ${ctx.profile.format.description}\nWhy they publish: ${ctx.profile.motive}\nWhere they stand: ${ctx.profile.stance}` : ""}
${host}

## This post
Format: ${ctx.format} · label: ${ctx.label}
Brief: ${BRIEF[spec.role]}

## Facts you may state (cite by id)
${facts}

## Outline (the template writer's version: same facts and stance; write your own, better one)
${outline.title}
${outline.body}

## This voice's recent posts (don't repeat them)
${recent}${
  ctx.lore?.length
    ? `

## Fan lore (shared jokes and nicknames, not facts: use one only if it fits naturally)
${ctx.lore.map((l) => `- ${l}`).join("\n")}`
    : ""
}`;
}

/** Writes posts with a model, metered against the season's stories account; the template writer is the fallback. */
export function modelWriter(deps: { db: Db; llm: LlmClient; gate: EditorialGate }): StoryWriter {
  const { db, llm, gate } = deps;
  return {
    async write(spec, ctx) {
      const outline = offlineDraft(spec);
      const fallback = (why: string): WriteResult => ({
        draft: outline,
        writer: { kind: "offline", model: null },
        costMicroUsd: 0,
        fallback: why,
      });
      const key = `story/1:${spec.key}`;
      await db`insert into agent_runs (agent_kind, agent_id, purpose, season_id, idempotency_key, status)
        values ('story', ${ctx.outlet.id}, 'post', ${ctx.seasonId}, ${key}, 'queued') on conflict (idempotency_key) do nothing`;
      const [run] = await db<{ id: string; status: string; output: Draft | null; cost_micro_usd: string }[]>`
        update agent_runs set attempt = attempt + 1, status = case when status in ('succeeded', 'failed', 'skipped_budget') then status else 'running' end,
          started_at = coalesce(started_at, now())
        where idempotency_key = ${key} returning id, status, output, cost_micro_usd::text`;
      // A retried job: the draft was already written and paid for.
      if (run!.status === "succeeded" && run!.output)
        return {
          draft: run!.output,
          writer: { kind: "model", model: llm.model },
          costMicroUsd: Number(run!.cost_micro_usd),
        };
      // It already failed or ran out of budget: the templates write it, without paying again.
      if (run!.status === "failed" || run!.status === "skipped_budget")
        return fallback(`an earlier attempt ${run!.status === "failed" ? "failed" : "had no budget"}`);

      const check = (d: Draft) => [
        ...checkPost(d, { format: ctx.format, label: ctx.label, knowledge: ctx.knowledge, upcoming: ctx.upcoming }),
        ...modelProblems(d, ctx.knowledge),
      ];
      const system = SYSTEM;
      let prompt = promptFor(spec, ctx, outline);
      let input = 0;
      let output = 0;
      const finish = async (status: "succeeded" | "failed" | "skipped_budget", out: Draft | null, error?: string) => {
        const cost = storyCost(input, output);
        if (input + output > 0)
          await gate.settle({
            seasonId: ctx.seasonId,
            runId: run!.id,
            costMicroUsd: cost,
            provider: llm.provider,
            model: llm.model,
            inputTokens: input,
            outputTokens: output,
          });
        else await gate.release({ seasonId: ctx.seasonId, runId: run!.id });
        await db`update agent_runs set status = ${status}, provider = ${llm.provider}, model = ${llm.model},
            output = ${out ? db.json(out as never) : null}, input_tokens = ${input}, output_tokens = ${output},
            cost_micro_usd = ${cost}, error = ${error ?? null}, finished_at = now()
          where id = ${run!.id}`;
        return cost;
      };
      for (let turn = 0; turn < 2; turn++) {
        const estimate = storyCost(Math.ceil(prompt.length / 3) + 600, STORY_MAX_OUTPUT);
        if (!(await gate.reserve({ seasonId: ctx.seasonId, runId: run!.id, estimateMicroUsd: estimate }))) {
          await finish("skipped_budget", null, "stories budget exhausted");
          return fallback("stories budget exhausted");
        }
        let draft: Draft;
        try {
          const res = await llm.complete({
            system,
            prompt,
            schema: PostDraft,
            task: "story.post",
            context: { spec, outline },
            maxTokens: STORY_MAX_OUTPUT,
          });
          input += res.inputTokens;
          output += res.outputTokens;
          draft = res.output;
        } catch (e) {
          const why = `model unavailable: ${(e as Error).message.slice(0, 200)}`;
          await finish("failed", null, why);
          return fallback(why);
        }
        const problems = check(draft);
        if (!problems.length) {
          const cost = await finish("succeeded", draft);
          return { draft, writer: { kind: "model", model: llm.model }, costMicroUsd: cost };
        }
        prompt = `${promptFor(spec, ctx, outline)}

## Your previous draft was rejected
${draft.title}
${draft.body}

Problems: ${problems.join("; ")}
Rewrite it so every problem is fixed.`;
        if (turn === 1) {
          const why = `draft rejected: ${problems.join("; ").slice(0, 200)}`;
          await finish("failed", null, why);
          return fallback(why);
        }
      }
      return fallback("unreachable");
    },
  };
}

/** The writer the worker uses: GPT-6.3 when configured (or an OpenAI key is set), else the templates. */
export function storyWriterFor(
  db: Db,
  config: { STORY_WRITER?: "openai" | "offline" },
  env: Record<string, string | undefined> = process.env,
  deps: { llm?: LlmClient; gate?: EditorialGate } = {},
): StoryWriter {
  const mode = config.STORY_WRITER ?? (env.OPENAI_API_KEY ? "openai" : "offline");
  if (mode === "offline") return offlineWriter;
  return modelWriter({ db, llm: deps.llm ?? llmForModel(STORY_MODEL, env), gate: deps.gate ?? storiesGate(db) });
}

export const STORIES_ROUND_JOB = "stories.round";

const WORDS: Record<string, number> = {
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
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};
const GENDERED = /\b(he|she|him|her|his|hers|himself|herself)\b/i;

/**
 * Checks for model drafts on top of the publication checks: numbers must be on the record (the
 * templates only ever print numbers from facts), and nobody's gender is guessed.
 */
export function modelProblems(d: Draft, k: EditorialFacts): string[] {
  const out: string[] = [];
  const text = `${d.title}\n${d.body}`;
  const g = text.match(GENDERED);
  if (g) out.push(`don't guess anyone's gender ('${g[1]}'): use their name or they/them`);
  const known = new Set<string>();
  for (const f of k.facts)
    for (const n of `${f.statement} ${JSON.stringify(f.value ?? "")}`.match(/\d+(?:\.\d+)?/g) ?? [])
      known.add(String(Number(n)));
  const used = [
    ...(text.match(/\d+(?:\.\d+)?/g) ?? []).map((n) => String(Number(n))),
    ...(text.toLowerCase().match(new RegExp(`\\b(${Object.keys(WORDS).join("|")})\\b`, "g")) ?? []).map((w) =>
      String(WORDS[w]),
    ),
  ];
  const unknown = [...new Set(used.filter((n) => !known.has(n)))];
  if (unknown.length) out.push(`numbers that aren't in the facts: ${unknown.join(", ")}`);
  return out;
}
