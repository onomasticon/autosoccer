/**
 * Producing a round show edition (show/1): freeze the round's facts at the cutoff, plan the
 * programme, let the model writer improve the presenters' lines, voice what the budget allows, lay
 * it out on one clock and publish. One edition per league, season, round and programme (version 1
 * unless a correction supersedes it). A worker claims an edition before producing it, so concurrent
 * jobs and restarts never produce or pay twice; programmes fail independently.
 */
import { PROGRAMME_NAMES, type Programme, type ShowCue, type ShowSpeaker } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import type { ReplayStore } from "@autosoccer/sim-adapter";
import type { LlmClient } from "../agents/llm.ts";
import { type EditorialGate, storiesBudgetSummary } from "../ledger/service.ts";
import type { SpeechClient } from "../social/speech.ts";
import { afterTheWhistle } from "./after-the-whistle.ts";
import { type RoundFacts, roundFacts } from "./facts.ts";
import { buildRewind, REWIND_VOICES, rewindTitle } from "./rewind.ts";
import { type Block, estimateSec, type Line, layout, lines } from "./rundown.ts";
import { polish } from "./script.ts";
import { voiceLines } from "./voice.ts";

export interface ProduceDeps {
  db: Db;
  store: ReplayStore | null;
  /** The model writer for presenters' lines (null: templates only). */
  llm: LlmClient | null;
  /** The voice (null: captions only). */
  speak: SpeechClient | null;
  gate: EditorialGate;
}

/** A plan for one programme: its blocks, its cast and how each speaker sounds. */
export interface Plan {
  title: string;
  blocks: Block[];
  speakers: ShowSpeaker[];
  notes: string[];
  brief: string;
  voiceOf: (speaker: string) => { voice: string; instructions: string };
  /** Lines the model writer may rewrite (presenters, never recorded answers or quotes). */
  polishable: (l: Line) => boolean;
  /** Runs once the edition is published (e.g. recording a prediction). */
  afterPublish?: (editionId: string) => Promise<void>;
}

export type Planner = (db: Db, facts: RoundFacts, edition: { id: string; slug: string }) => Promise<Plan>;

const rewindPlanner: Planner = async (_db, facts) => {
  const p = buildRewind(facts);
  return {
    title: rewindTitle(facts),
    ...p,
    brief: `Rewind is a calm, retrospective highlights show: one narrator (Morgan Vale) travelling from ground to ground. Measured, warm, specific; no hype, no jokes, no studio talk.`,
    voiceOf: (s) => ({
      voice: REWIND_VOICES[s] ?? "cedar",
      instructions:
        s === "rewind-narrator"
          ? "A calm, warm documentary narrator looking back on the round. Unhurried, clear."
          : "A live match commentator: energetic on goals, quick, but always clear.",
    }),
    polishable: (l) => l.speaker === "rewind-narrator",
  };
};

const planners: Partial<Record<Programme, Planner>> = { rewind: rewindPlanner, "after-the-whistle": afterTheWhistle };
export function registerPlanner(p: Programme, planner: Planner) {
  planners[p] = planner;
}

export const editionSlug = (programme: Programme, seasonSlug: string, round: number, version = 1) =>
  `${programme}-${seasonSlug}-round-${round}${version > 1 ? `-v${version}` : ""}`;

/** Ensures the edition row exists (as preparing), returning it. */
export async function ensureEdition(db: Db, seasonId: string, round: number, programme: Programme) {
  const [s] = await db<{ slug: string; name: string; league_id: string }[]>`
    select slug, name, league_id from seasons where id = ${seasonId}`;
  if (!s) throw new Error(`season ${seasonId} not found`);
  const title =
    programme === "rewind"
      ? rewindTitle({ round, season: { name: s.name } as RoundFacts["season"] })
      : `${PROGRAMME_NAMES[programme]} · ${s.name}, round ${round}`;
  const [last] = await db<{ round: number; completed_at: Date }[]>`
    select f.round, max(m.completed_at) as completed_at from fixtures f join matches m on m.fixture_id = f.id
    where f.season_id = ${seasonId} and f.round = ${round} group by f.round`;
  await db`insert into show_editions (slug, league_id, season_id, round, programme, title, cutoff)
    values (${editionSlug(programme, s.slug, round)}, ${s.league_id}, ${seasonId}, ${round}, ${programme}, ${title}, ${last?.completed_at ?? new Date()})
    on conflict (league_id, season_id, round, programme, version) do nothing`;
  const [e] = await db<{ id: string; slug: string; status: string; attempts: number; updated_at: Date }[]>`
    select id, slug, status, attempts, updated_at from show_editions
    where season_id = ${seasonId} and round = ${round} and programme = ${programme} and status <> 'superseded'
    order by version desc limit 1`;
  return e!;
}

/** How long a claim lasts before another worker may take over a stalled edition. */
export const STALL_MINUTES = 20;

export async function produceEdition(
  deps: ProduceDeps,
  input: { seasonId: string; round: number; programme: Programme; now?: Date },
): Promise<{ status: "published" | "failed" | "skipped"; slug: string; error?: string }> {
  const { db } = deps;
  const now = input.now ?? new Date();
  // Leagues that are no longer active (concluded, archived) get no new shows.
  const [league] = await db<{ status: string }[]>`
    select l.status from seasons s join leagues l on l.id = s.league_id where s.id = ${input.seasonId}`;
  if (league?.status !== "active") return { status: "skipped", slug: "" };
  const e = await ensureEdition(db, input.seasonId, input.round, input.programme);
  if (e.status === "published") return { status: "skipped", slug: e.slug };
  // Claim it: a fresh edition, a failed one, or one whose producer stalled.
  const [claimed] = await db<{ id: string }[]>`
    update show_editions set attempts = attempts + 1, status = 'preparing', error = null, updated_at = now()
    where id = ${e.id} and (status = 'failed' or (status = 'preparing' and (attempts = 0 or updated_at < now() - ${`${STALL_MINUTES} minutes`}::interval)))
    returning id`;
  if (!claimed) return { status: "skipped", slug: e.slug };
  const planner = planners[input.programme];
  // A long edition (a ten-fixture round, voiced line by line) keeps its claim fresh while it works,
  // so it's never mistaken for a stalled one and taken over.
  const touch = setInterval(
    () =>
      void db`update show_editions set updated_at = now() where id = ${e.id} and status = 'preparing'`.catch(() => {}),
    60_000,
  );
  try {
    if (!planner) throw new Error(`no planner for ${input.programme}`);
    const facts = await roundFacts(db, deps.store, input.seasonId, input.round, now);
    const plan = await planner(db, facts, e);
    const all = lines(plan.blocks);

    // Budget: what's left this season, shared across the rounds to come and both programmes.
    const budget = await storiesBudgetSummary(db, input.seasonId, "shows");
    const roundsLeft = Math.max(1, facts.rounds - input.round + 1);
    const allowance = Math.max(0, Math.floor(budget.remainingMicroUsd / roundsLeft / 2));
    let cost = 0;
    let writer: { kind: "offline" | "model"; model: string | null } = { kind: "offline", model: null };
    if (deps.llm) {
      const names = Object.fromEntries(plan.speakers.map((s) => [s.id, `${s.name} (${s.role})`]));
      const r = await polish(
        { db, llm: deps.llm, gate: deps.gate },
        {
          key: `show/1:script:${e.slug}`,
          seasonId: input.seasonId,
          agentId: facts.league.id,
          brief: plan.brief,
          speakers: names,
          lines: all.filter(plan.polishable),
          capMicroUsd: Math.floor(allowance * 0.35),
        },
      );
      for (const l of all) {
        const t = r.texts.get(l.id);
        if (t) l.text = t;
      }
      cost += r.costMicroUsd;
      if (r.model && r.texts.size) writer = { kind: "model", model: r.model };
      if (r.rejected)
        plan.notes.push(
          `${r.rejected} rewritten line${r.rejected === 1 ? "" : "s"} failed the checks; the template wording was kept.`,
        );
    }
    let voiced = new Map<string, { uri: string; durationSec: number }>();
    if (deps.speak && deps.store) {
      const v = await voiceLines(
        { db, store: deps.store, speak: deps.speak, gate: deps.gate },
        {
          slug: e.slug,
          seasonId: input.seasonId,
          agentId: facts.league.id,
          lines: all,
          voiceOf: plan.voiceOf,
          capMicroUsd: Math.max(0, allowance - cost),
        },
      );
      voiced = v.voiced;
      cost += v.costMicroUsd;
      if (v.skipped)
        plan.notes.push(
          `${v.skipped} line${v.skipped === 1 ? " is" : "s are"} captioned only: the shows budget didn't stretch to voicing ${v.skipped === 1 ? "it" : "them"}.`,
        );
    } else plan.notes.push("Captions only: no voice is configured.");
    const laid = layout(
      plan.blocks,
      (l) => voiced.get(l.id)?.durationSec ?? estimateSec(l.text),
      (l) => (voiced.has(l.id) ? `/shows/${e.slug}/audio/${l.id}.mp3` : null),
    );
    const audio = Object.fromEntries([...voiced].map(([id, v]) => [id, v.uri]));
    const rundown = {
      speakers: plan.speakers,
      chapters: laid.chapters,
      cues: laid.cues as ShowCue[],
      notes: [...new Set(plan.notes)],
      writer,
      audio,
    };
    await db`update show_editions set status = 'published', title = ${plan.title}, cutoff = ${facts.cutoff},
        rundown = ${db.json(rundown as never)}, duration_sec = ${laid.durationSec}, voiced = ${voiced.size > 0},
        cost_micro_usd = cost_micro_usd + ${cost}, published_at = now(), updated_at = now()
      where id = ${e.id}`;
    await plan.afterPublish?.(e.id);
    return { status: "published", slug: e.slug };
  } catch (err) {
    const msg = (err as Error).message.slice(0, 500);
    await db`update show_editions set status = 'failed', error = ${msg}, updated_at = now() where id = ${e.id}`;
    return { status: "failed", slug: e.slug, error: msg };
  } finally {
    clearInterval(touch);
  }
}
