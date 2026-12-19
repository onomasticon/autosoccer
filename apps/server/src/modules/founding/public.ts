/** How a league began (inaugural/1), as its public page shows it: official records only. */
import type { LeagueFounding, Team } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { seasonTeams } from "../league/read.ts";
import { TEAMS, type TeamRow, toTeam } from "../mappers.ts";
import { modelBySlug } from "../models/registry.ts";
import { MAX_ROUNDS } from "./service.ts";

export async function leagueFounding(db: Db, leagueId: string): Promise<LeagueFounding | null> {
  const [l] = await db<{ inaugural: { rule: string; opens: string } | null; inaugural_season_id: string | null }[]>`
    select inaugural, inaugural_season_id from leagues where id = ${leagueId}`;
  if (!l?.inaugural) return null;
  const founders = await db<
    {
      model: string;
      status: "invited" | "proposed" | "founded" | "awaiting" | "withdrawn" | "handed_over";
      rounds: number;
      team_id: string | null;
      live: boolean | null;
      handed_to: string | null;
      took_over_from: string | null;
      handover_at: Date | null;
      accepted_round: number | null;
      joined_late: boolean;
    }[]
  >`
    select f.model, f.status, f.rounds, coalesce(f.team_id, c.team_id) as team_id,
      (select min(s.round) from founding_submissions s
        where s.founder_id = f.id and s.accepted and coalesce(s.review, 'approved') = 'approved')::int as accepted_round,
      -- Founders invited together when founding started; one invited well after is a later addition.
      f.created_at > (select min(o.created_at) from founders o where o.league_id = f.league_id) + interval '1 minute'
        as joined_late,
      (c.provenance->>'live')::boolean as live,
      n.model as handed_to, p.model as took_over_from, coalesce(f.handed_over_at, p.handed_over_at) as handover_at
    from founders f left join club_charters c on c.founder_id = f.id
      left join founders n on n.took_over_from = f.id
      left join founders p on p.id = f.took_over_from
    where f.league_id = ${leagueId} order by f.status = 'founded' desc, f.model`;
  const asKnown = l.inaugural_season_id ? await seasonTeams(db, l.inaugural_season_id) : new Map<string, Team>();
  const team = async (id: string | null): Promise<Team | null> => {
    if (!id) return null;
    const known = asKnown.get(id);
    if (known) return known;
    const [t] = await db<TeamRow[]>`select * from ${TEAMS(db)} where id = ${id}`;
    return t ? toTeam(t) : null;
  };
  const [held] = await db<{ n: number }[]>`
    select coalesce(max(s.round), 0)::int as n from founding_submissions s join founders f on f.id = s.founder_id
    where f.league_id = ${leagueId}`;
  let recruitment: LeagueFounding["recruitment"] = null;
  if (l.inaugural_season_id) {
    const [r] = await db<{ rounds: number; recruited: number; net: number }[]>`
      select (select count(*) from market_windows where season_id = ${l.inaugural_season_id} and kind = 'recruitment' and phase = 'closed')::int as rounds,
        (select count(*) from free_agent_offers o join market_windows w on w.id = o.window_id
          where w.season_id = ${l.inaugural_season_id} and w.kind = 'recruitment' and o.outcome = 'signed')::int as recruited,
        (select count(*) from club_ledger where season_id = ${l.inaugural_season_id} and kind = 'recruitment')::int as net`;
    recruitment = { rounds: r!.rounds, recruited: r!.recruited, safetyNet: r!.net };
  }
  return {
    rule: l.inaugural.rule,
    opensAt: new Date(l.inaugural.opens).toISOString(),
    rounds: { scheduled: MAX_ROUNDS, held: held?.n ?? 0 },
    founders: await Promise.all(
      founders.map(async (f) => {
        const spec = modelBySlug(f.model);
        return {
          model: {
            slug: f.model,
            provider: spec?.provider ?? "unknown",
            apiModelId: spec?.apiModelId ?? f.model,
            route: spec?.route ?? "direct",
            host: spec?.host?.name ?? null,
          },
          status: f.status,
          rounds: f.rounds,
          acceptedRound: f.accepted_round,
          joinedLate: f.joined_late,
          team: await team(f.team_id),
          live: f.live,
          handover: f.handover_at ? { from: f.took_over_from, to: f.handed_to, at: f.handover_at.toISOString() } : null,
        };
      }),
    ),
    recruitment,
  };
}
