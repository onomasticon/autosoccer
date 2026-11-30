/**
 * Divisions (divisions/1). A season can be divided: each club is in one division
 * (`season_teams.division`, 1 is the top), plays only the clubs of its own division (a double round
 * robin each, on the same rounds and the same calendar), and each division has its own table, title
 * race and winner. The top division's winner is the league's champion.
 *
 * At each rollover the bottom `promoted` clubs of a division swap places with the top `promoted` of
 * the division below (founding/rollover.ts); a withdrawn club is placed last, so it goes down.
 *
 * Dividing a season that hasn't kicked off (`bun run leagues divide`) is an operator step: the clubs
 * are split by a completed season's final table, the unplayed calendar is drawn again for the
 * divisions, and the midseason market window moves to the new halfway point.
 */
import type { Db } from "@autosoccer/db";
import type { InauguralSettings } from "../founding/inaugural.ts";
import { type CalendarConfig, DEFAULT_CALENDAR, seasonCalendar } from "./calendar.ts";
import { standingRows } from "./read.ts";
import { fixtureSeed, seededOrder } from "./schedule.ts";

export const DIVISIONS_RULE = "divisions/1";

const NAMES = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
export const divisionName = (n: number) => `Division ${NAMES[n - 1] ?? n}`;

/**
 * Next season's divisions from this season's, given each division's final table (club ids in finishing
 * order, top division first): the bottom `promoted` of each division swap with the top of the next.
 */
export function nextDivisions(tables: string[][], promoted: number): string[][] {
  if (tables.some((t) => t.length <= 2 * promoted))
    throw new Error(`each division needs more than ${2 * promoted} clubs to promote and relegate ${promoted}`);
  return tables.map((t, i) => {
    const up = i + 1 < tables.length ? tables[i + 1]!.slice(0, promoted) : [];
    const down = i > 0 ? tables[i - 1]!.slice(-promoted) : [];
    const stay = t.slice(i > 0 ? promoted : 0, i + 1 < tables.length ? t.length - promoted : t.length);
    return [...down, ...stay, ...up];
  });
}

/** Each division's final table (club ids in finishing order, top division first), or null when undivided. */
export async function divisionTables(db: Db, seasonId: string): Promise<string[][] | null> {
  const { rows } = await standingRows(db, seasonId);
  if (!rows.some((r) => r.division)) return null;
  const n = Math.max(...rows.map((r) => r.division ?? 0));
  return Array.from({ length: n }, (_, i) => rows.filter((r) => r.division === i + 1).map((r) => r.team.id));
}

/** How many clubs go up and down between divisions in a league (0 when it isn't divided). */
export async function promotedIn(db: Db, seasonId: string): Promise<number> {
  const [l] = await db<{ inaugural: InauguralSettings | null }[]>`
    select l.inaugural from leagues l join seasons s on s.league_id = l.id where s.id = ${seasonId}`;
  return l?.inaugural?.divisions?.promoted ?? 0;
}

export interface DivideInput {
  league: string;
  season: string;
  /** A completed season of the league whose final table splits the clubs (top clubs to Division One). */
  by: string;
  /** How many divisions (default 2): the clubs are split evenly. */
  divisions?: number;
  /** Clubs promoted and relegated between neighbouring divisions at each season's end. */
  promoted: number;
  /** Matchday slots for the new calendar, UTC hours (default: the league's calendar). */
  slotHoursUtc?: number[];
  now?: Date;
  dryRun?: boolean;
}

export interface DivideResult {
  season: string;
  divisions: Array<{ division: number; name: string; teams: string[] }>;
  rounds: number;
  fixtures: number;
  firstKickoff: string;
  lastKickoff: string;
  midseason: { opens: string; closes: string; effectiveRound: number } | null;
  promoted: number;
  applied: boolean;
}

class DryRun extends Error {
  constructor(readonly result: DivideResult) {
    super("dry run");
  }
}

/** Divides a season that hasn't started: see the module comment. */
export async function divideSeason(db: Db, input: DivideInput): Promise<DivideResult> {
  const count = input.divisions ?? 2;
  if (!Number.isInteger(count) || count < 2 || count > 9) throw new Error("divisions must be 2 to 9");
  if (!Number.isInteger(input.promoted) || input.promoted < 1) throw new Error("promoted must be at least 1");
  const now = input.now ?? new Date();
  try {
    return await db.begin(async (tx) => {
      const t = tx as unknown as Db;
      const [l] = await t<{ id: string; inaugural: InauguralSettings | null }[]>`
        select id, inaugural from leagues where slug = ${input.league} for update`;
      if (!l) throw new Error(`no league ${input.league}`);
      if (!l.inaugural)
        throw new Error(`${input.league} has no calendar/1 settings: only a Phase 2 league can be divided`);
      const [s] = await t<{ id: string; slug: string; seed: string; status: string }[]>`
        select id, slug, seed::text, status from seasons where slug = ${input.season} and league_id = ${l.id} for update`;
      if (!s) throw new Error(`no season ${input.season} in ${input.league}`);
      if (!["scheduled", "active"].includes(s.status)) throw new Error(`${s.slug} is ${s.status}`);
      const [started] = await t<{ n: number }[]>`
        select count(*)::int as n from fixtures f where f.season_id = ${s.id}
          and (f.status <> 'scheduled' or exists (select 1 from matches m where m.fixture_id = f.id))`;
      if (started!.n)
        throw new Error(`${s.slug} has already started: only a season before its first round can be divided`);
      const [refs] = await t<{ n: number }[]>`
        select (select count(*) from jobs j where j.payload->>'fixtureId' in (select id::text from fixtures where season_id = ${s.id})
                  and j.status in ('queued', 'running'))::int
             -- A failed run (e.g. a preview that hit a provider error) changed nothing: its fixture link is
             -- cleared when the fixture is redrawn (on delete set null), and the run stays on record.
             + (select count(*) from agent_runs r where r.fixture_id in (select id from fixtures where season_id = ${s.id})
                  and r.status <> 'failed')::int as n`;
      if (refs!.n) throw new Error(`${s.slug} has match work queued or done for its fixtures: it can't be redrawn`);
      const [already] = await t`select 1 from season_teams where season_id = ${s.id} and division is not null`;
      if (already) throw new Error(`${s.slug} is already divided`);

      const [by] = await t<{ id: string; status: string }[]>`
        select id, status from seasons where slug = ${input.by} and league_id = ${l.id}`;
      if (!by || by.status !== "completed") throw new Error(`${input.by} isn't a completed season of ${input.league}`);
      const clubs = await t<{ id: string; slug: string }[]>`
        select t.id, t.slug from season_teams st join teams t on t.id = st.team_id where st.season_id = ${s.id}`;
      const { rows } = await standingRows(t, by.id);
      const order = rows.map((r) => r.team.id).filter((id) => clubs.some((c) => c.id === id));
      const missing = clubs.filter((c) => !order.includes(c.id));
      if (missing.length) throw new Error(`not in ${input.by}'s table: ${missing.map((c) => c.slug).join(", ")}`);
      if (clubs.length % count || (clubs.length / count) % 2)
        throw new Error(`${clubs.length} clubs can't make ${count} divisions of an even size`);
      const size = clubs.length / count;
      if (size <= 2 * input.promoted)
        throw new Error(`divisions of ${size} can't promote and relegate ${input.promoted}`);
      const slug = new Map(clubs.map((c) => [c.id, c.slug]));
      const seed = Number(s.seed);
      const groups = Array.from({ length: count }, (_, i) =>
        seededOrder(
          order.slice(i * size, (i + 1) * size).map((id) => ({ slug: slug.get(id)! })),
          seed,
        ).map((c) => c.slug),
      );

      // The calendar from the season's preseason window, as rollover drew it, now for divisions.
      const [pre] = await t<{ opens_at: Date }[]>`
        select opens_at from market_windows where season_id = ${s.id} and kind = 'preseason'`;
      if (!pre) throw new Error(`${s.slug} has no preseason window`);
      const calendar: Partial<CalendarConfig> = {
        ...l.inaugural.calendar,
        ...(input.slotHoursUtc ? { slotHoursUtc: input.slotHoursUtc } : {}),
      };
      const cfg: CalendarConfig = { ...DEFAULT_CALENDAR, foundingDays: 0, ...calendar, clubs: clubs.length };
      const cal = seasonCalendar(groups, pre.opens_at, cfg);
      const first = cal.rounds[0]!.firstKickoff;
      if (first.getTime() <= now.getTime() + cfg.tacticsLockMinutes * 60_000)
        throw new Error(`the redrawn round 1 (${first.toISOString()}) is too close or past: it would lock tactics now`);
      const mid = cal.windows.find((w) => w.kind === "midseason");
      const half = cal.rounds.length / 2;

      for (const [i, g] of groups.entries())
        await t`update season_teams st set division = ${i + 1} from teams tm
          where st.season_id = ${s.id} and tm.id = st.team_id and tm.slug = any(${g})`;
      await t`delete from fixtures where season_id = ${s.id}`;
      const id = new Map(clubs.map((c) => [c.slug, c.id]));
      let fixtures = 0;
      for (const r of cal.rounds)
        for (const f of r.fixtures) {
          await t`insert into fixtures (season_id, round, home_team_id, away_team_id, seed, scheduled_at)
            values (${s.id}, ${r.round}, ${id.get(f.home)!}, ${id.get(f.away)!},
              ${fixtureSeed(seed, r.round, f.home, f.away)}, ${f.kickoff})`;
          fixtures++;
        }
      await t`update seasons set starts_at = ${first} where id = ${s.id}`;
      if (mid)
        await t`update market_windows set opens_at = ${mid.opens}, phase_ends_at = ${mid.closes},
            deadline = ${mid.closes}, effective_round = ${half + 1}
          where season_id = ${s.id} and kind = 'midseason' and phase <> 'closed'`;
      // Later seasons keep the divisions (and this calendar): founding/rollover.ts.
      const settings: InauguralSettings = {
        ...l.inaugural,
        calendar,
        divisions: { promoted: input.promoted },
      };
      await t`update leagues set inaugural = ${t.json(settings as never)} where id = ${l.id}`;

      const last = cal.rounds.at(-1)!.lastKickoff;
      const result: DivideResult = {
        season: s.slug,
        divisions: groups.map((g, i) => ({
          division: i + 1,
          name: divisionName(i + 1),
          teams: order.slice(i * size, (i + 1) * size).map((x) => slug.get(x)!),
        })),
        rounds: cal.rounds.length,
        fixtures,
        firstKickoff: first.toISOString(),
        lastKickoff: last.toISOString(),
        midseason: mid
          ? { opens: mid.opens.toISOString(), closes: mid.closes.toISOString(), effectiveRound: half + 1 }
          : null,
        promoted: input.promoted,
        applied: !input.dryRun,
      };
      if (input.dryRun) throw new DryRun(result);
      return result;
    });
  } catch (e) {
    if (e instanceof DryRun) return { ...e.result, applied: false };
    throw e;
  }
}
