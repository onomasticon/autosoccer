/**
 * Club and league cast (cast/1 staff, #204). Seeds the people around each live club and league, and
 * reads their advice from the record. Nobody here decides anything: the AI manager picks the side
 * and the tactics, the league's rules are authoritative, and no advice is passed to the model.
 *
 * - Club staff (owner, sporting director, assistant, scout, academy director): fictional people,
 *   seeded once per club from its id.
 * - Captain: a real roster player, the one with the most league starts for the club, picked once
 *   per club and season (a captain who leaves is replaced at the next sync).
 * - League officials (commissioner, three referees, disciplinary and finance officials, players'
 *   representative) and three agents who each represent a share of the league's players.
 *
 * Idempotent and additive: seeds are unique, so a repeated sync changes nothing.
 */
import type {
  Advice,
  ClubStaffResponse,
  ClubStaffRole,
  LeagueCastResponse,
  LeagueOfficial,
  RoleBrief,
  StaffMember,
} from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { creatorName } from "./media.ts";
import { personaFor, personSlug, stream } from "./persona.ts";

export const STAFF_TITLE: Record<ClubStaffRole | "captain", string> = {
  owner: "Owner",
  director: "Sporting director",
  assistant: "Assistant coach",
  scout: "Chief scout",
  academy: "Academy director",
  captain: "Captain",
};

export const BRIEFS: Record<ClubStaffRole | "captain" | LeagueOfficial | "agent", RoleBrief> = {
  owner: {
    responsibility: "Owns the club and answers for its budget and its place in the league.",
    access: "The table, the club's finances and its results.",
    incentive: "A club that finishes where it can afford to, and no worse.",
  },
  director: {
    responsibility: "Shapes the squad and how it's picked over a season.",
    access: "The squad, its record this season and its contracts.",
    incentive: "The best players playing: a top scorer left out is wasted money.",
  },
  assistant: {
    responsibility: "Works the training ground and reads each match for the manager.",
    access: "The club's own match records and its tactics.",
    incentive: "A side that fixes what the last match showed.",
  },
  scout: {
    responsibility: "Watches other clubs' players for the next window.",
    access: "Every club's official record.",
    incentive: "Finding the player before anyone else does.",
  },
  academy: {
    responsibility: "Brings the club's academy graduates through.",
    access: "The graduates' records and starts.",
    incentive: "First-team minutes for the players the club raised.",
  },
  captain: {
    responsibility: "Leads the side on the pitch and speaks for the dressing room.",
    access: "What every player sees: the club's matches and team sheets.",
    incentive: "A settled side and a fair shot for everyone in it.",
  },
  commissioner: {
    responsibility: "Runs the league: its calendar, its rules and its seasons.",
    access: "Every official record.",
    incentive: "A league that runs on time, by its rules, for every club.",
  },
  referee: {
    responsibility:
      "Officiates matches. In this league the simulator applies the laws of the game, so the panel reviews records rather than blowing whistles.",
    access: "Match records and replays.",
    incentive: "Matches decided by the players, within the laws.",
  },
  disciplinary: {
    responsibility: "Applies the league's rules on conduct, eligibility and registrations.",
    access: "Registrations, lineups and the league's rules.",
    incentive: "The same rule for every club, every time.",
  },
  finance: {
    responsibility: "Watches the clubs' books under the league's finance rules.",
    access: "Every club's official finances.",
    incentive: "No club spending money it doesn't have.",
  },
  "players-rep": {
    responsibility: "Speaks for the league's players on contracts and playing time.",
    access: "Contracts, registrations and appearances.",
    incentive: "Players paid and picked fairly.",
  },
  agent: {
    responsibility: "Represents players across clubs in contracts and transfers.",
    access: "Their clients' records and the transfer market.",
    incentive: "Their clients playing, and moving when it pays.",
  },
};

const OFFICIAL_TITLES: Array<{ key: LeagueOfficial; title: string }> = [
  { key: "commissioner", title: "Commissioner" },
  { key: "referee", title: "Referee (panel 1)" },
  { key: "referee", title: "Referee (panel 2)" },
  { key: "referee", title: "Referee (panel 3)" },
  { key: "disciplinary", title: "Disciplinary officer" },
  { key: "finance", title: "Finance officer" },
  { key: "players-rep", title: "Players' representative" },
];
const AGENCIES = ["Northline Representation", "Keel & Crest Sports", "Fourfold Management"];
const officialKey = (title: string): LeagueOfficial =>
  OFFICIAL_TITLES.find((o) => o.title === title)?.key ?? "commissioner";

export const NOTE =
  "Advice from the club's staff, read from the official record. The AI manager decides the side and the tactics; none of this is passed to it.";

async function personFor(db: Db, seed: string): Promise<{ id: string; created: boolean }> {
  const name = creatorName(seed);
  const [p] = await db<{ id: string; created: boolean }[]>`
    insert into people (slug, name, kind, persona, seed)
    values (${personSlug(name, seed)}, ${name}, 'person', ${db.json(personaFor(seed) as never)}, ${seed})
    on conflict (seed) do update set name = people.name returning id, (xmax = 0) as created`;
  return p!;
}

export interface StaffSyncResult {
  staff: number;
  captains: number;
  officials: number;
  represented: number;
  captainsEnded: number;
}

export async function syncStaff(db: Db): Promise<StaffSyncResult> {
  const out: StaffSyncResult = { staff: 0, captains: 0, officials: 0, represented: 0, captainsEnded: 0 };
  const leagues = await db<{ id: string; season_id: string }[]>`
    select l.id, (select id from seasons s where s.league_id = l.id order by created_at desc limit 1) as season_id
    from leagues l where l.status = 'active'
      and exists (select 1 from seasons s where s.league_id = l.id and s.status in ('scheduled', 'active', 'completed'))
    order by l.created_at`;
  for (const l of leagues) {
    const clubs = await db<{ id: string }[]>`
      select team_id as id from season_teams where season_id = ${l.season_id} order by team_id`;
    for (const c of clubs) {
      for (const role of ["owner", "director", "assistant", "scout", "academy"] as const) {
        const p = await personFor(db, `staff:${c.id}:${role}`);
        const r = await db`insert into person_roles (person_id, role, team_id, title)
          values (${p.id}, ${role}, ${c.id}, ${STAFF_TITLE[role]}) on conflict do nothing returning id`;
        out.staff += r.length;
      }
      // The captain: most league starts for the club, among its current players (shirt breaks ties).
      // A captain who has left the club (a transfer, retirement) hands the armband on.
      const ended = await db`
        update person_roles r set ended_at = now()
        where r.role = 'captain' and r.team_id = ${c.id} and r.ended_at is null and not exists (
          select 1 from person_roles x join players p on p.id = x.player_id
          where x.person_id = r.person_id and x.role = 'player' and p.team_id = ${c.id} and p.retired_season_id is null)
        returning id`;
      out.captainsEnded += ended.length;
      const [cap] = await db<{ id: string }[]>`
        select 1 from person_roles where role = 'captain' and team_id = ${c.id} and season_id = ${l.season_id}
          and ended_at is null`;
      if (!cap) {
        const [pick] = await db<{ person_id: string }[]>`
          select r.person_id from players p join person_roles r on r.player_id = p.id
          where p.team_id = ${c.id} and p.retired_season_id is null and p.emergency_season_id is null
          order by (
            select count(*) from matches m join fixtures f on f.id = m.fixture_id
            where m.status = 'completed' and (
              (f.home_team_id = ${c.id} and m.request->'home'->'starters' @> jsonb_build_array(jsonb_build_object('playerId', p.id::text)))
              or (f.away_team_id = ${c.id} and m.request->'away'->'starters' @> jsonb_build_array(jsonb_build_object('playerId', p.id::text))))
          ) desc, p.shirt_number, p.id limit 1`;
        if (pick) {
          await db`insert into person_roles (person_id, role, team_id, season_id, title)
            values (${pick.person_id}, 'captain', ${c.id}, ${l.season_id}, 'Captain') on conflict do nothing`;
          out.captains++;
        }
      }
    }
    for (const o of OFFICIAL_TITLES) {
      const p = await personFor(db, `official:${l.id}:${o.title}`);
      const r = await db`insert into person_roles (person_id, role, league_id, title)
        values (${p.id}, 'official', ${l.id}, ${o.title}) on conflict do nothing returning id`;
      out.officials += r.length;
    }
    const agents: string[] = [];
    for (const name of AGENCIES) {
      const p = await personFor(db, `agent:${l.id}:${name}`);
      await db`insert into person_roles (person_id, role, league_id, title)
        values (${p.id}, 'agent', ${l.id}, ${name}) on conflict do nothing`;
      agents.push(p.id);
    }
    // Each current player without an agent in this league gets one, picked from their id.
    const unrepresented = await db<{ person_id: string; player_id: string }[]>`
      select r.person_id, p.id as player_id from players p join person_roles r on r.player_id = p.id
      join season_teams st on st.team_id = p.team_id and st.season_id = ${l.season_id}
      where p.retired_season_id is null and not exists (
        select 1 from person_relationships x where x.to_person_id = r.person_id and x.kind = 'represents'
          and x.from_person_id = any(${agents}::uuid[]))`;
    for (const u of unrepresented) {
      const agent = agents[Math.floor(stream(`agent/1:${u.player_id}`)() * agents.length)]!;
      const r =
        await db`insert into person_relationships (from_person_id, to_person_id, kind, source, note, since_season_id)
        values (${agent}, ${u.person_id}, 'represents', 'seeded', 'Their agent', ${l.season_id}) on conflict do nothing returning id`;
      out.represented += r.length;
    }
  }
  return out;
}

/** The club's most recent completed league match, from its side. */
async function lastMatch(db: Db, teamId: string) {
  const [m] = await db<
    {
      id: string;
      side: "home" | "away";
      gf: number;
      ga: number;
      stats: { home: { possession: number; shots: number }; away: { possession: number; shots: number } };
      request: { home: { starters: Array<{ playerId: string }> }; away: { starters: Array<{ playerId: string }> } };
      season_id: string;
      round: number;
    }[]
  >`
    select m.id, case when f.home_team_id = ${teamId} then 'home' else 'away' end as side,
      case when f.home_team_id = ${teamId} then m.home_score else m.away_score end as gf,
      case when f.home_team_id = ${teamId} then m.away_score else m.home_score end as ga,
      m.stats, m.request, f.season_id, f.round
    from matches m join fixtures f on f.id = m.fixture_id
    where m.status = 'completed' and ${teamId} in (f.home_team_id, f.away_team_id)
    order by m.completed_at desc limit 1`;
  return m ?? null;
}

async function seasonScorers(db: Db, seasonId: string) {
  return db<{ player_id: string; name: string; team_id: string; team: string; goals: number }[]>`
    select p.id as player_id, p.name, t.id as team_id, t.name as team, count(*)::int as goals
    from matches m join fixtures f on f.id = m.fixture_id cross join lateral jsonb_array_elements(m.events) g
    join players p on p.id = (g->>'scorerId')::uuid
    join teams t on t.id = (case when g->>'side' = 'away' then f.away_team_id else f.home_team_id end)
    where f.season_id = ${seasonId} and m.status = 'completed' and g->>'type' = 'goal'
      and coalesce((g->>'ownGoal')::boolean, false) = false
    group by 1, 2, 3, 4 order by goals desc, p.name`;
}

/** Each staff member's advice for the next decision, from the record. Null when the record says nothing. */
export async function adviceFor(db: Db, teamId: string): Promise<Partial<Record<ClubStaffRole, Advice>>> {
  const m = await lastMatch(db, teamId);
  if (!m) return {};
  const out: Partial<Record<ClubStaffRole, Advice>> = {};
  const scorers = await seasonScorers(db, m.season_id);
  const ours = scorers.filter((s) => s.team_id === teamId);
  const started = new Set(m.request[m.side].starters.map((s) => s.playerId));

  // Owner: where the club stands.
  const table = await db<{ team_id: string; pts: number; gd: number; gf: number }[]>`
    select t.team_id, sum(t.pts)::int as pts, sum(t.gf - t.ga)::int as gd, sum(t.gf)::int as gf from (
      select f.home_team_id as team_id, m.home_score as gf, m.away_score as ga,
        case when m.home_score > m.away_score then 3 when m.home_score = m.away_score then 1 else 0 end as pts
      from matches m join fixtures f on f.id = m.fixture_id where f.season_id = ${m.season_id} and m.status = 'completed'
      union all
      select f.away_team_id, m.away_score, m.home_score,
        case when m.away_score > m.home_score then 3 when m.away_score = m.home_score then 1 else 0 end
      from matches m join fixtures f on f.id = m.fixture_id where f.season_id = ${m.season_id} and m.status = 'completed'
    ) t group by 1 order by pts desc, gd desc, gf desc, team_id`;
  // Position counts only clubs strictly ahead (points, goal difference, goals), so ties say "joint".
  const me = table.find((r) => r.team_id === teamId);
  if (me) {
    const key = (r: (typeof table)[number]) => [r.pts, r.gd, r.gf];
    const better = (a: number[], b: number[]) =>
      a[0]! > b[0]! || (a[0] === b[0] && (a[1]! > b[1]! || (a[1] === b[1] && a[2]! > b[2]!)));
    const pos = 1 + table.filter((r) => better(key(r), key(me))).length;
    const joint = table.filter((r) => r.team_id !== teamId && key(r).join() === key(me).join()).length > 0;
    const place = `${joint ? "joint " : ""}${ordinal(pos)}`;
    const n = table.length;
    out.owner = {
      text:
        pos === 1
          ? joint
            ? `Level at the top after round ${m.round}. The owner wants the club clear of the pack.`
            : `Top of the table after round ${m.round}. The owner expects the club to stay there.`
          : pos <= Math.ceil(n / 3)
            ? `${capital(place)} after round ${m.round}: the owner wants a push for the top.`
            : pos > n - Math.ceil(n / 4)
              ? `${capital(place)} of ${n} after round ${m.round}. The owner wants the club clear of the bottom, and soon.`
              : `${capital(place)} of ${n} after round ${m.round}. The owner expects a top-half finish.`,
      basis: "Results this season (by points, goal difference, goals scored)",
      matchId: null,
    };
  }

  // Sporting director: the top scorer should play.
  const top = ours[0];
  if (top && !(ours[1] && ours[1].goals === top.goals) && !started.has(top.player_id))
    out.director = {
      text: `Start ${top.name}: ${top.goals} league goal${top.goals === 1 ? "" : "s"} this season, the most at the club, and not in the last starting side.`,
      basis: "The season's scorers and the last team sheet",
      matchId: m.id,
    };
  else if (top)
    out.director = {
      text: `Keep ${top.name} in the side: ${top.goals} league goal${top.goals === 1 ? "" : "s"}, the club's leading scorer.`,
      basis: "The season's scorers",
      matchId: null,
    };

  // Assistant: what the last match showed.
  const us = m.stats[m.side];
  const them = m.stats[m.side === "home" ? "away" : "home"];
  out.assistant = {
    text:
      us.shots < them.shots
        ? `Out-shot ${them.shots}–${us.shots} last time. Get more shots away.`
        : us.possession < 0.45
          ? `Only ${Math.round(us.possession * 100)}% of the ball last time. Keep it longer.`
          : m.gf <= m.ga
            ? `${us.shots} shots to their ${them.shots} and still ${m.gf === m.ga ? "only a draw" : "beaten"}. Make the chances count.`
            : `${m.gf}–${m.ga}, ${us.shots} shots to ${them.shots}. Don't change what's working.`,
    basis: "The club's last match record",
    matchId: m.id,
  };

  // Scout: the league's top scorer elsewhere.
  const target = scorers.find((s) => s.team_id !== teamId);
  if (target)
    out.scout = {
      text: `Watch ${target.name} at ${target.team}: ${target.goals} league goal${target.goals === 1 ? "" : "s"} this season.`,
      basis: "The season's scorers",
      matchId: null,
    };

  // Academy director: the graduate with the fewest starts.
  const [grad] = await db<{ name: string; starts: number }[]>`
    select p.name, (select count(*)::int from matches x join fixtures f on f.id = x.fixture_id
      where f.season_id = ${m.season_id} and x.status = 'completed' and (
        (f.home_team_id = ${teamId} and x.request->'home'->'starters' @> jsonb_build_array(jsonb_build_object('playerId', p.id::text)))
        or (f.away_team_id = ${teamId} and x.request->'away'->'starters' @> jsonb_build_array(jsonb_build_object('playerId', p.id::text))))
    ) as starts
    from players p where p.team_id = ${teamId} and p.academy_season_id is not null and p.retired_season_id is null
    order by starts, p.shirt_number limit 1`;
  if (grad)
    out.academy = {
      text: `Give ${grad.name} a start: ${grad.starts} start${grad.starts === 1 ? "" : "s"} this season for an academy graduate.`,
      basis: "Academy graduates' starts this season",
      matchId: null,
    };
  return out;
}

const capital = (x: string) => x[0]!.toUpperCase() + x.slice(1);
const ordinal = (n: number) =>
  `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

export async function clubStaff(db: Db, teamSlug: string): Promise<ClubStaffResponse | null> {
  const [t] = await db<{ id: string }[]>`select id from teams where slug = ${teamSlug}`;
  if (!t) return null;
  const rows = await db<
    {
      role: ClubStaffRole | "captain";
      title: string;
      slug: string;
      name: string;
      kind: "person" | "ai";
      player_id: string | null;
    }[]
  >`
    select r.role, r.title, p.slug, p.name, p.kind,
      (select x.player_id from person_roles x where x.person_id = p.id and x.role = 'player') as player_id
    from person_roles r join people p on p.id = r.person_id
    where r.team_id = ${t.id} and r.ended_at is null and (
      r.role in ('owner', 'director', 'assistant', 'scout', 'academy')
      or (r.role = 'captain' and r.season_id = (select s.id from seasons s join season_teams st on st.season_id = s.id
        where st.team_id = ${t.id} order by s.created_at desc limit 1)))`;
  const order = ["owner", "director", "assistant", "scout", "academy", "captain"];
  const advice = await adviceFor(db, t.id);
  const staff: StaffMember[] = rows
    .sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role))
    .map((r) => ({
      person: { slug: r.slug, name: r.name, kind: r.kind },
      role: r.role,
      title: r.title,
      brief: BRIEFS[r.role],
      advice: r.role === "captain" ? null : (advice[r.role] ?? null),
      playerId: r.role === "captain" ? r.player_id : null,
    }));
  return { contract: "cast/1", staff, note: NOTE };
}

export async function leagueCast(db: Db, leagueSlug: string): Promise<LeagueCastResponse | null> {
  const [l] = await db<
    { id: string; slug: string; name: string }[]
  >`select id, slug, name from leagues where slug = ${leagueSlug}`;
  if (!l) return null;
  const rows = await db<
    { role: "official" | "agent"; title: string; slug: string; name: string; kind: "person" | "ai"; clients: number }[]
  >`
    select r.role, r.title, p.slug, p.name, p.kind,
      (select count(*)::int from person_relationships x join person_roles pr on pr.person_id = x.to_person_id and pr.role = 'player'
        join players pl on pl.id = pr.player_id and pl.retired_season_id is null
        where x.from_person_id = p.id and x.kind = 'represents') as clients
    from person_roles r join people p on p.id = r.person_id
    where r.league_id = ${l.id} and r.role in ('official', 'agent') and r.ended_at is null
    order by r.role desc, r.started_at, r.title`;
  return {
    contract: "cast/1",
    league: { slug: l.slug, name: l.name },
    officials: rows.map((r) => ({
      person: { slug: r.slug, name: r.name, kind: r.kind },
      role: r.role,
      title: r.title,
      brief: r.role === "agent" ? BRIEFS.agent : BRIEFS[officialKey(r.title)],
      clients: r.role === "agent" ? r.clients : null,
    })),
  };
}
