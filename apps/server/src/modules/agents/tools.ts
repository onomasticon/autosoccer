/**
 * Read-only look-ups a manager can ask for before its pre-match decision.
 *
 * They are not native tool calls: every model in the league already answers in structured JSON, so
 * the first answer carries an optional `lookups` list next to a draft decision. When it asks for
 * any, the server answers them from official records and the manager decides once more, with the
 * results, under the plain decision schema (no further look-ups). One look-up round, at most
 * MAX_LOOKUPS look-ups, each round one more model call charged to the club's compute budget.
 *
 * Every answer is built from persisted match records of completed matches before this round:
 * nothing is estimated, and nothing here writes.
 */
import { type ControllerDeployment, TacticalConfigV1, type TeamSize } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { z } from "zod";
import { completedMatches, type MatchJoin, matchFact } from "./facts.ts";
import { fmtMatch, MANAGER_TOOLS, MAX_LOOKUPS, preMatchDecision } from "./prompts.ts";

export { MANAGER_TOOLS, MAX_LOOKUPS };

export type ToolName = keyof typeof MANAGER_TOOLS;
const TOOL_NAMES = Object.keys(MANAGER_TOOLS) as [ToolName, ...ToolName[]];

export const Lookup = z
  .object({
    tool: z.enum(TOOL_NAMES),
    club: z.string().nullable().describe("a club name for club_matches and head_to_head; null otherwise"),
  })
  .strict();
export type Lookup = z.infer<typeof Lookup>;

/** The pre-match decision with the optional look-up list added (empty means decide now). */
export function preMatchWithLookups(size: TeamSize) {
  return preMatchDecision(size).extend({
    lookups: z
      .array(Lookup)
      .max(MAX_LOOKUPS)
      .default([])
      .describe(
        `optional: up to ${MAX_LOOKUPS} look-ups to see before deciding; leave empty to decide now. If you list any, this answer is a draft: you get the results and decide once more`,
      ),
  });
}

export interface LookupCtx {
  seasonId: string;
  teamId: string;
  opponentId: string;
  /** Last round whose matches count (the round before the fixture being decided). */
  upToRound: number;
}

type Deployed = { home: { deployment: ControllerDeployment }; away: { deployment: ControllerDeployment } };
const configOf = (d: ControllerDeployment | undefined) => {
  const t = d?.kind === "tactical" ? TacticalConfigV1.safeParse(d.config) : null;
  return t?.success ? t.data : null;
};

/** The season's clubs by name (as named this season), for resolving a manager's `club` argument. */
async function seasonClubs(db: Db, seasonId: string) {
  return db<{ id: string; name: string }[]>`
    select distinct t.id, team_name_as_of(t.id, ${seasonId}) as name
    from fixtures f join teams t on t.id in (f.home_team_id, f.away_team_id)
    where f.season_id = ${seasonId}`;
}

async function resolveClub(db: Db, ctx: LookupCtx, club: string | null) {
  const clubs = await seasonClubs(db, ctx.seasonId);
  if (!club) return clubs.find((c) => c.id === ctx.opponentId) ?? null;
  const want = club.trim().toLowerCase();
  return clubs.find((c) => c.name.toLowerCase() === want) ?? null;
}

const record = (ms: { gf: number; ga: number }[]) => {
  const w = ms.filter((m) => m.gf > m.ga).length;
  const d = ms.filter((m) => m.gf === m.ga).length;
  const gf = ms.reduce((s, m) => s + m.gf, 0);
  const ga = ms.reduce((s, m) => s + m.ga, 0);
  return `P${ms.length} W${w} D${d} L${ms.length - w - d} · goals ${gf}–${ga} · ${((3 * w + d) / ms.length).toFixed(2)} points a game`;
};

async function resultsBySetup(db: Db, ctx: LookupCtx): Promise<string> {
  const ms = await completedMatches(db, ctx.seasonId, ctx.teamId, ctx.upToRound, 1000);
  if (!ms.length) return "No matches played yet this season.";
  const groups = new Map<string, { gf: number; ga: number; shots: number; against: number }[]>();
  for (const m of ms) {
    const home = m.home_team_id === ctx.teamId;
    const t = configOf((home ? m.request.home : m.request.away).deployment);
    const key = t ? `${t.formation}, ${t.pressing} press, ${t.lineHeight} line` : "league baseline";
    const us = home ? m.stats.home : m.stats.away;
    const them = home ? m.stats.away : m.stats.home;
    const g = groups.get(key) ?? [];
    g.push({
      gf: home ? m.home_score : m.away_score,
      ga: home ? m.away_score : m.home_score,
      shots: us.shots,
      against: them.shots,
    });
    groups.set(key, g);
  }
  return [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([k, g]) => {
      const avg = (f: (x: (typeof g)[number]) => number) => (g.reduce((s, x) => s + f(x), 0) / g.length).toFixed(1);
      return `- ${k}: ${record(g)} · shots ${avg((x) => x.shots)}–${avg((x) => x.against)} a game`;
    })
    .join("\n");
}

async function clubMatches(db: Db, ctx: LookupCtx, club: string | null): Promise<string> {
  const c = await resolveClub(db, ctx, club);
  if (!c) return `No club named "${club}" plays this season.`;
  const ms = await completedMatches(db, ctx.seasonId, c.id, ctx.upToRound, 1000);
  if (!ms.length) return "No matches played yet this season.";
  return ms
    .reverse()
    .map((m) =>
      fmtMatch(matchFact(m, c.id))
        .replace("· their tactics:", "· opponent's tactics:")
        .replace("· our tactics:", `· ${c.name} tactics:`),
    )
    .join("\n");
}

async function headToHead(db: Db, ctx: LookupCtx, club: string | null): Promise<string> {
  const c = await resolveClub(db, ctx, club);
  if (!c) return `No club named "${club}" plays this season.`;
  if (c.id === ctx.teamId) return "That is your own club.";
  const ms = await db<(MatchJoin & { season: string; current: boolean })[]>`
    select f.round, f.home_team_id, f.away_team_id, s.name as season, (f.season_id = ${ctx.seasonId}) as current,
      team_name_as_of(f.home_team_id, f.season_id) as home_name, team_name_as_of(f.away_team_id, f.season_id) as away_name,
      m.home_score, m.away_score, m.stats, m.request, m.events
    from fixtures f join matches m on m.fixture_id = f.id join seasons s on s.id = f.season_id
    where m.status = 'completed'
      and ((f.home_team_id = ${ctx.teamId} and f.away_team_id = ${c.id}) or (f.home_team_id = ${c.id} and f.away_team_id = ${ctx.teamId}))
      and (f.season_id <> ${ctx.seasonId} or f.round <= ${ctx.upToRound})
    order by s.created_at, f.round`;
  if (!ms.length) return "You have never played them.";
  return ms.map((m) => `${m.current ? "This season" : m.season}, ${fmtMatch(matchFact(m, ctx.teamId))}`).join("\n");
}

async function leagueSetups(db: Db, ctx: LookupCtx): Promise<string> {
  const ms = await db<{ home_score: number; away_score: number; request: Deployed }[]>`
    select m.home_score, m.away_score, m.request from fixtures f join matches m on m.fixture_id = f.id
    where f.season_id = ${ctx.seasonId} and m.status = 'completed' and f.round <= ${ctx.upToRound}`;
  if (!ms.length) return "No matches played yet this season.";
  const by = {
    formation: new Map<string, { gf: number; ga: number }[]>(),
    press: new Map<string, { gf: number; ga: number }[]>(),
  };
  for (const m of ms)
    for (const side of ["home", "away"] as const) {
      const t = configOf(m.request[side].deployment);
      const r = side === "home" ? { gf: m.home_score, ga: m.away_score } : { gf: m.away_score, ga: m.home_score };
      for (const [k, map] of [
        [t?.formation ?? "baseline", by.formation],
        [t ? `${t.pressing} press` : "baseline", by.press],
      ] as const) {
        const g = map.get(k) ?? [];
        g.push(r);
        map.set(k, g);
      }
    }
  const lines = (map: Map<string, { gf: number; ga: number }[]>) =>
    [...map.entries()]
      .sort((a, b) => b[1].length - a[1].length)
      .map(([k, g]) => `- ${k}: ${record(g)}`)
      .join("\n");
  return `${ms.length} matches. Team-matches by formation:\n${lines(by.formation)}\nBy press:\n${lines(by.press)}\nThese are associations, not causes: stronger squads may favour some setups.`;
}

async function playerStats(db: Db, ctx: LookupCtx): Promise<string> {
  const players = await db<{ id: string; shirt_number: number; name: string; position: string }[]>`
    select id, shirt_number, name, position from players
    where retired_season_id is null and team_id = ${ctx.teamId} order by shirt_number`;
  const ms = await completedMatches(db, ctx.seasonId, ctx.teamId, ctx.upToRound, 1000);
  const stat = new Map(players.map((p) => [p.id, { starts: 0, goals: 0 }]));
  for (const m of ms) {
    const side = m.home_team_id === ctx.teamId ? "home" : "away";
    const starters = (m.request as unknown as Record<"home" | "away", { starters?: Array<{ playerId: string }> }>)[side]
      .starters;
    for (const s of starters ?? []) {
      const r = stat.get(s.playerId);
      if (r) r.starts++;
    }
    for (const e of m.events)
      if (e.type === "goal" && !e.ownGoal && e.side === side && e.scorerId) {
        const r = stat.get(e.scorerId);
        if (r) r.goals++;
      }
  }
  return `${ms.length} matches this season.\n${players
    .map((p) => {
      const r = stat.get(p.id)!;
      return `- ${p.shirt_number} · ${p.name} · ${p.position}: ${r.starts} start${r.starts === 1 ? "" : "s"}, ${r.goals} goal${r.goals === 1 ? "" : "s"}`;
    })
    .join("\n")}`;
}

/** Answers each look-up from official records; repeated look-ups are answered once. */
export async function runLookups(db: Db, ctx: LookupCtx, lookups: Lookup[]): Promise<string> {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of lookups.slice(0, MAX_LOOKUPS)) {
    const key = `${l.tool}:${(l.club ?? "").toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const club = l.tool === "club_matches" || l.tool === "head_to_head" ? l.club : null;
    const body =
      l.tool === "results_by_setup"
        ? await resultsBySetup(db, ctx)
        : l.tool === "club_matches"
          ? await clubMatches(db, ctx, club)
          : l.tool === "head_to_head"
            ? await headToHead(db, ctx, club)
            : l.tool === "league_setups"
              ? await leagueSetups(db, ctx)
              : await playerStats(db, ctx);
    out.push(
      `### ${l.tool}${club ? ` (${club})` : l.tool === "club_matches" || l.tool === "head_to_head" ? " (your next opponent)" : ""}\n${body}`,
    );
  }
  return out.join("\n\n");
}
