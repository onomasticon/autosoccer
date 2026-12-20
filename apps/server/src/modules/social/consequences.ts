/**
 * Consequences (consequences/1, #204): what verified events change, bounded and logged.
 *
 * - A settled prediction (checked against the official record) moves its outlet's credibility
 *   (+3 right, -2 wrong) and reach (+4% right, -1% wrong). Credibility stays within 5–95, and an
 *   outlet's net change in a season is capped at ±15 points of credibility and ±25% of reach, so a
 *   lucky run can't run away with it. Small voices that call it right earn attention this way.
 * - Each official result moves the club's supporter sentiment (+6 a win, -6 a defeat, 0 a draw,
 *   -3 more while a selection story at the club is unresolved), within -100..100. A new season
 *   starts at half the last one's mood.
 * - The manager's pre-match facts carry one line: the supporters' mood and its basis. It's context
 *   only. Nothing here changes a lineup, a result or a rule.
 *
 * Only records move anything, never posts, so nothing amplifies itself. Each effect is logged once
 * per cause (unique kind, subject and cause), so a retry or a rerun never applies it twice.
 */
import type { Db } from "@autosoccer/db";

export const CONSEQUENCES_RULE = "consequences/1";
export const CREDIBILITY = { right: 3, wrong: -2, min: 5, max: 95, seasonCap: 15 } as const;
export const REACH = { right: 0.04, wrong: -0.01, seasonCap: 0.25 } as const;
export const SENTIMENT = { win: 6, draw: 0, loss: -6, openStory: -3, carry: 0.5 } as const;
/**
 * Renewal terms: a loyal player at a club whose supporters are happy takes a little less than the
 * market wage, a mercenary at an unhappy one asks a little more. Never more than ±5%.
 */
export const RENEWAL = { loyalty: 0.03, mood: 0.02, cap: 0.05 } as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Applies a settled prediction to its outlet, once. Returns true when it changed something. */
export async function predictionConsequence(
  db: Db,
  p: { postId: string; outletId: string; outcome: "right" | "wrong"; seasonId: string | null },
): Promise<boolean> {
  return db.begin(async (tx) => {
    const t = tx as unknown as Db;
    const [o] = await t<{ credibility: number; reach: number }[]>`
      select credibility, reach from outlets where id = ${p.outletId} for update`;
    if (!o) return false;
    const cause = `prediction:${p.postId}`;
    const [seen] = await t`select 1 from consequences where subject_id = ${p.outletId} and cause = ${cause} limit 1`;
    if (seen) return false;
    // This season's net change so far, to keep within the caps.
    const [net] = await t<{ cred: number; reach: number }[]>`
      select coalesce(sum(case when kind = 'credibility' then after - before end), 0)::float as cred,
        coalesce(sum(case when kind = 'reach' then (after - before) / nullif(before, 0) end), 0)::float as reach
      from consequences where subject_id = ${p.outletId} and season_id is not distinct from ${p.seasonId}`;
    const right = p.outcome === "right";
    const credStep = right ? CREDIBILITY.right : CREDIBILITY.wrong;
    const credRoom = right ? CREDIBILITY.seasonCap - net!.cred : -CREDIBILITY.seasonCap - net!.cred;
    const credDelta = right ? Math.min(credStep, Math.max(0, credRoom)) : Math.max(credStep, Math.min(0, credRoom));
    const credAfter = clamp(o.credibility + credDelta, CREDIBILITY.min, CREDIBILITY.max);
    const reachStep = right ? REACH.right : REACH.wrong;
    const reachRoom = right ? REACH.seasonCap - net!.reach : -REACH.seasonCap - net!.reach;
    const reachRate = right ? Math.min(reachStep, Math.max(0, reachRoom)) : Math.max(reachStep, Math.min(0, reachRoom));
    const reachAfter = Math.max(1, Math.round(o.reach * (1 + reachRate)));
    const inputs = { rule: CONSEQUENCES_RULE, outcome: p.outcome, postId: p.postId, seasonNet: net };
    await t`insert into consequences (kind, subject_kind, subject_id, season_id, cause, before, after, inputs) values
      ('credibility', 'outlet', ${p.outletId}, ${p.seasonId}, ${cause}, ${o.credibility}, ${credAfter}, ${t.json(inputs as never)}),
      ('reach', 'outlet', ${p.outletId}, ${p.seasonId}, ${cause}, ${o.reach}, ${reachAfter}, ${t.json(inputs as never)})`;
    await t`update outlets set credibility = ${credAfter}, reach = ${reachAfter} where id = ${p.outletId}`;
    return true;
  });
}

/** Moves supporter sentiment for every completed match not yet counted. Returns the matches applied. */
export async function applySentiment(db: Db): Promise<number> {
  const rows = await db<
    { match_id: string; season_id: string; home: string; away: string; hs: number; as: number; round: number }[]
  >`
    select m.id as match_id, f.season_id, f.home_team_id as home, f.away_team_id as away,
      m.home_score as hs, m.away_score as "as", f.round
    from matches m join fixtures f on f.id = m.fixture_id join seasons s on s.id = f.season_id
    join leagues l on l.id = s.league_id and l.status = 'active'
    where m.status = 'completed' and s.status in ('active', 'completed')
      and not exists (select 1 from consequences c where c.kind = 'sentiment' and c.cause = 'result:' || m.id::text)
    order by m.completed_at, m.id`;
  let n = 0;
  for (const r of rows) {
    await db.begin(async (tx) => {
      const t = tx as unknown as Db;
      for (const [team, gf, ga] of [
        [r.home, r.hs, r.as],
        [r.away, r.as, r.hs],
      ] as const) {
        const result = gf > ga ? "win" : gf < ga ? "loss" : "draw";
        const [open] = await t<{ n: number }[]>`
          select count(*)::int as n from stories where team_id = ${team} and season_id = ${r.season_id}
            and status <> 'withdrawn' and opened_round < ${r.round}
            -- Unresolved going into this match (as of then, not as of now): deterministic on a rerun.
            and (status in ('open', 'developing') or last_round >= ${r.round})`;
        const delta = SENTIMENT[result] + (open!.n > 0 ? SENTIMENT.openStory : 0);
        const before = await currentSentiment(t, team, r.season_id);
        const after = clamp(before + delta, -100, 100);
        const inserted = await t`
          insert into consequences (kind, subject_kind, subject_id, season_id, cause, before, after, inputs)
          values ('sentiment', 'team', ${team}, ${r.season_id}, ${`result:${r.match_id}`}, ${before}, ${after},
            ${t.json({ rule: CONSEQUENCES_RULE, result, score: `${gf}–${ga}`, round: r.round, openStories: open!.n } as never)})
          on conflict do nothing returning id`;
        if (!inserted.length) continue;
        await t`insert into club_sentiment (team_id, season_id, value) values (${team}, ${r.season_id}, ${after})
          on conflict (team_id, season_id) do update set value = excluded.value, updated_at = now()`;
      }
    });
    n++;
  }
  return n;
}

/** The club's sentiment this season; a new season starts from half of the last one's. */
export async function currentSentiment(db: Db, teamId: string, seasonId: string): Promise<number> {
  const [cur] = await db<{ value: number }[]>`
    select value from club_sentiment where team_id = ${teamId} and season_id = ${seasonId}`;
  if (cur) return cur.value;
  const [prev] = await db<{ value: number }[]>`
    select cs.value from club_sentiment cs join seasons s on s.id = cs.season_id
    where cs.team_id = ${teamId} and cs.season_id <> ${seasonId} order by s.created_at desc limit 1`;
  return Math.round((prev?.value ?? 0) * SENTIMENT.carry);
}

export type Mood = "delighted" | "behind the team" | "patient" | "restless" | "angry";

export function moodOf(value: number): Mood {
  return value >= 40
    ? "delighted"
    : value >= 10
      ? "behind the team"
      : value > -10
        ? "patient"
        : value > -40
          ? "restless"
          : "angry";
}

/** The supporters' mood for a manager's facts (context only), or null before any result. */
export async function supporterMood(
  db: Db,
  teamId: string,
  seasonId: string,
): Promise<{ mood: Mood; value: number; basis: string } | null> {
  const [r] = await db<{ value: number }[]>`
    select value from club_sentiment where team_id = ${teamId} and season_id = ${seasonId}`;
  if (!r) return null;
  const [last] = await db<{ inputs: { result: string; score: string; round: number } }[]>`
    select inputs from consequences where kind = 'sentiment' and subject_id = ${teamId} and season_id = ${seasonId}
    order by created_at desc, id desc limit 1`;
  return {
    mood: moodOf(r.value),
    value: r.value,
    basis: last
      ? `results this season, most recently a ${last.inputs.score} ${last.inputs.result} in round ${last.inputs.round}`
      : "results this season",
  };
}

/** The renewal rate against the market wage (-5%..+5%) from a player's loyalty (0–100) and the club's mood. */
export function renewalRate(loyalty: number, sentiment: number): number {
  const rate = -RENEWAL.loyalty * ((loyalty - 50) / 50) - RENEWAL.mood * (sentiment / 100);
  return Math.round(clamp(rate, -RENEWAL.cap, RENEWAL.cap) * 1000) / 1000 || 0; // no -0
}

export interface RenewalTerms {
  wage: number;
  market: number;
  rate: number;
  loyalty: number | null;
  sentiment: number;
  /** Plain words for the manager and the record, e.g. "loyal to the club (-2.4%)". */
  note: string;
}

/** What renewing a player costs: the market wage moved by their loyalty and the supporters' mood. */
export async function renewalTerms(
  db: Db,
  p: { playerId: string; teamId: string; seasonId: string; market: number },
): Promise<RenewalTerms> {
  const [row] = await db<{ loyalty: number | null }[]>`
    select (pe.persona->'personality'->>'loyalty')::int as loyalty
    from person_roles r join people pe on pe.id = r.person_id
    where r.player_id = ${p.playerId} and r.role = 'player' limit 1`;
  const loyalty = row?.loyalty ?? null;
  const sentiment = await currentSentiment(db, p.teamId, p.seasonId);
  // No persona on record: the market wage, unchanged.
  const rate = loyalty === null ? 0 : renewalRate(loyalty, sentiment);
  // Unadjusted renewals keep the exact market wage; adjusted ones round to the nearest Ȼ10k.
  const wage = rate === 0 ? p.market : Math.round((p.market * (1 + rate)) / 10_000) * 10_000;
  const parts = [
    loyalty === null ? null : loyalty >= 65 ? "loyal to the club" : loyalty <= 35 ? "follows the money" : null,
    sentiment >= 10 ? "the supporters are behind the team" : sentiment <= -10 ? "the supporters are unhappy" : null,
  ].filter(Boolean);
  const pct = `${rate > 0 ? "+" : ""}${(rate * 100).toFixed(1)}%`;
  return {
    wage,
    market: p.market,
    rate,
    loyalty,
    sentiment,
    note: rate === 0 || parts.length === 0 ? "the market wage" : `${parts.join(", and ")} (${pct} on the market wage)`,
  };
}
