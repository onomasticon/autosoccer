/**
 * A reproducible story scenario (story/1, #204) for tests and the demo: a clean offline league in
 * which one club's AI manager leaves its leading scorer out for chosen rounds. Matches are played by
 * the real simulator and worker, and the story engine runs after each round exactly as it does live.
 * Nothing in the engine knows about the scenario: it only reads the record.
 */
import type { Db } from "@autosoccer/db";
import { MemoryReplayStore, type ReplayStore } from "@autosoccer/sim-adapter";
import { buildHandlers } from "../../jobs/handlers.ts";
import { createWorker } from "../../jobs/worker.ts";
import type { LlmClient, LlmRequest, LlmResponse } from "../agents/llm.ts";
import { offlineManagerLlm } from "../agents/offline.ts";
import type { ManagerFacts } from "../agents/prompts.ts";
import { managerRoundHook, seedManagers } from "../agents/service.ts";
import { syncMedia } from "../cast/media.ts";
import { syncCast } from "../cast/sync.ts";
import { offlineEditorialLlm } from "../editorial/offline.ts";
import { seedJournalists } from "../editorial/service.ts";
import { SEED_TEAMS } from "../league/seed-data.ts";
import { advanceSeason, createSeason, seedTeams } from "../league/service.ts";
import { processRound, type RoundSummary } from "./engine.ts";
import type { StoryWriter } from "./model-writer.ts";
import { settlePredictions } from "./publish.ts";

const MODEL = "claude-opus-5-5";

/**
 * The offline manager, except that one club leaves out its in-form scorer in the given rounds. It
 * changes only the starters, never the record, and gives no reason beyond the offline rationale.
 */
export function benchingManager(
  team: string,
  plan: { bench: number[]; recall: number[] },
  leader: (round: number) => Promise<number | null>,
): LlmClient {
  const base = offlineManagerLlm(MODEL);
  let benched: number | null = null;
  return {
    provider: base.provider,
    model: base.model,
    async complete<T>(req: LlmRequest<T>): Promise<LlmResponse<T>> {
      const res = await base.complete(req);
      const f = req.context as ManagerFacts;
      if (req.task !== "manager.pre_match" || f.team?.name !== team) return res;
      const out = res.output as { starters: number[] };
      const swap = (from: number, to: number) =>
        ({
          ...res,
          output: { ...out, starters: out.starters.map((s) => (s === from ? to : s)) } as T,
        }) as LlmResponse<T>;
      const round = f.fixture.round;
      if (plan.bench.includes(round)) {
        const shirt = benched ?? (await leader(round));
        const sub = f.squad.find((p) => !out.starters.includes(p.shirt) && !p.injured && p.position !== "GK");
        if (shirt === null || !sub || !out.starters.includes(shirt)) return res;
        benched = shirt;
        return swap(shirt, sub.shirt);
      }
      if (plan.recall.includes(round) && benched !== null && !out.starters.includes(benched)) {
        // Back in, in place of whoever wears the shirt furthest forward (the last outfield starter).
        const out_ = [...out.starters].reverse().find((n) => f.squad.find((p) => p.shirt === n)?.position !== "GK");
        if (out_ === undefined) return res;
        const shirt = benched;
        benched = null;
        return swap(out_, shirt);
      }
      return res;
    },
  };
}

/** The shirt of a club's leading league scorer before a round. */
async function leaderShirt(db: Db, seasonId: string, team: string, round: number): Promise<number | null> {
  const [r, r2] = await db<{ shirt: number; goals: number }[]>`
    select p.shirt_number as shirt, count(*)::int as goals
    from matches m join fixtures f on f.id = m.fixture_id cross join lateral jsonb_array_elements(m.events) g
    join teams t on t.name = ${team} join players p on p.id = (g->>'scorerId')::uuid and p.team_id = t.id
    where f.season_id = ${seasonId} and f.round < ${round} and m.status = 'completed' and g->>'type' = 'goal'
      and coalesce((g->>'ownGoal')::boolean, false) = false
      and (case when g->>'side' = 'away' then f.away_team_id else f.home_team_id end) = t.id
    group by p.id, p.shirt_number order by count(*) desc, p.id limit 2`;
  return r && !(r2 && r2.goals === r.goals) ? r.shirt : null;
}

export interface ScenarioResult {
  seasonId: string;
  team: { id: string; name: string };
  rounds: RoundSummary[];
}

/** Plays `rounds` rounds of a fresh four-club season, running the story engine after each. */
export async function runScenario(
  db: Db,
  opts: {
    seed: number;
    team: string;
    bench: number[];
    recall?: number[];
    rounds: number;
    maxPosts?: number;
    /** Who writes the posts (default: the templates). */
    writer?: StoryWriter;
    /** Runs before the story engine processes a round (e.g. to set up a former player). */
    beforeStories?: (round: number, seasonId: string) => Promise<void>;
    /** Where match replays go (default: in memory). */
    store?: ReplayStore;
  },
): Promise<ScenarioResult> {
  await seedTeams(db);
  const { seasonId } = await createSeason(db, {
    slug: `story-demo-${opts.seed}`,
    name: "Season 1",
    seed: opts.seed,
    budgetPerTeamMicroUsd: 1_000_000,
    teamSlugs: SEED_TEAMS.map((x) => x.slug),
    startsAt: new Date("2027-01-01T12:00:00Z"),
    roundIntervalMinutes: 240,
    playersPerTeam: 7,
  });
  await seedManagers(db, seasonId, MODEL);
  await seedJournalists(db, MODEL);
  await syncCast(db);
  await syncMedia(db);
  const worker = createWorker({
    db,
    handlers: buildHandlers({
      db,
      store: opts.store ?? new MemoryReplayStore(),
      llm: benchingManager(opts.team, { bench: opts.bench, recall: opts.recall ?? [] }, (round) =>
        leaderShirt(db, seasonId, opts.team, round),
      ),
      editorialLlm: offlineEditorialLlm(MODEL),
      halfDurationSec: 30,
    }),
  });
  const hook = managerRoundHook(db);
  const summaries: RoundSummary[] = [];
  let processed = 0;
  for (let i = 0; i < 200 && processed < opts.rounds; i++) {
    await advanceSeason(db, seasonId, { beforeRound: hook });
    await worker.drain();
    const [r] = await db<{ round: number | null }[]>`
      select max(round)::int as round from fixtures f where season_id = ${seasonId}
        and not exists (select 1 from fixtures g where g.season_id = f.season_id and g.round = f.round and g.status <> 'completed')`;
    while (r?.round && processed < r.round && processed < opts.rounds) {
      processed++;
      await settlePredictions(db);
      await opts.beforeStories?.(processed, seasonId);
      summaries.push(await processRound(db, seasonId, processed, { maxPosts: opts.maxPosts, writer: opts.writer }));
    }
  }
  await settlePredictions(db);
  const [team] = await db<{ id: string; name: string }[]>`select id, name from teams where name = ${opts.team}`;
  return { seasonId, team: team!, rounds: summaries };
}
