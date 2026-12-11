/**
 * The league desk: news from off the pitch, written by the correspondent from official records,
 * in the league's own terms (the league, the clubs, their owners), never as release notes.
 *
 * Topics (one article per topic and subject, keyed like every article):
 *  - champions:  the final table, the margin, the champion's title count and the top scorer.
 *  - league:     changes to the league for a new season (clubs joining, the number of rounds, squad
 *                size, the money, transfer and bankruptcy rules coming into force, the league splitting
 *                into divisions). Only when something changed.
 *  - takeover:   a bankrupt club returning under new owners and a new name.
 *  - withdrawal: a club declared bankrupt mid-season, and what happens to its fixtures.
 *  - transfers:  the transfer window round-up, every completed deal with its fee.
 *  - finances:   what each club takes into the season: cash and the wage bill.
 *  - retirements: players who retired after last season, and the academy graduates replacing them.
 *
 * enqueueNews sweeps for these on every scheduler tick (idempotent job keys), looking only at the
 * newest two seasons, so a deploy never back-fills a league's whole history.
 */
import type { Fact, NewsTopic } from "@autosoccer/contracts";
import { tidyCredits } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { enqueue } from "../../jobs/queue.ts";
import { formatCredits } from "../finance/rules.ts";
import { clubPosition } from "../finance/settle.ts";
import { teamsAsOf } from "../insolvency/takeover.ts";
import { divisionName, divisionTables, promotedIn } from "../league/divisions.ts";
import { scorers, seasonDivisions, standingRows } from "../league/read.ts";
import { managerName } from "../mappers.ts";
import { teamModel } from "../models/display.ts";
import { completedDeals, unquote } from "../transfers/history.ts";
import { raceFact, standingFacts } from "./facts.ts";
import { rewriteByKey } from "./rewrite.ts";
import { championsAt, inCycle, MATCH_MINUTES, newsAt, seasonClock, seasonEnd } from "./timing.ts";

export const NEWS_JOB = "article.news";

export interface NewsSubject {
  topic: NewsTopic;
  seasonId: string;
  teamId?: string | null;
  /** transfers: the midseason window's round-up (the preseason window's by default). */
  window?: "midseason";
  /** A rewrite (rewriteNews): publish no earlier than this (ISO), not back in the story's cycle. */
  notBefore?: string;
}

export const newsKey = (s: NewsSubject) =>
  `${NEWS_JOB}:${s.topic}:${s.seasonId}${s.teamId ? `:${s.teamId}` : ""}${s.window ? `:${s.window}` : ""}`;

export interface NewsStory {
  facts: Fact[];
  /** The fact every version of the story must cite (the news itself). */
  lead: string;
  priority: number;
  publishAt: Date;
  teamIds: string[];
  round: number;
}

/** A fee this big makes the window a headline story (about twice a regular starter's guide fee). */
export const BIG_FEE = 5_000_000;

/**
 * How big a window round-up is: a quiet window is minor news, deals are news, a big signing is a
 * headline (it leads the homepage), and a league-record fee bigger still.
 */
export function transferPriority(fees: number[], previousRecord: number): number {
  if (!fees.length) return 45;
  const top = Math.max(...fees);
  if (top > previousRecord && top >= BIG_FEE) return 90;
  if (top >= BIG_FEE) return 85;
  return NEWS_PRIORITY.transfers;
}

/** The biggest fee paid in any earlier window (0 when there's none). */
async function recordFeeBefore(db: Db, windowId: string): Promise<number> {
  const [r] = await db<{ fee: string | null }[]>`
    select max(coalesce(b.agreed_fee, b.fee))::text as fee from transfer_bids b join transfer_windows w on w.id = b.window_id
    where b.status = 'completed' and w.id <> ${windowId}
      and w.created_at < (select created_at from transfer_windows where id = ${windowId})`;
  return Number(r?.fee ?? 0);
}

/** How big each story is. Champions are the headline; a quiet window is minor news. */
export const NEWS_PRIORITY: Record<NewsTopic, number> = {
  champions: 100,
  withdrawal: 95,
  league: 75,
  takeover: 80,
  transfers: 70,
  finances: 55,
  retirements: 60,
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : (xs[0] ?? ""));
const ordinal = (n: number) => {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return `${n}${n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th"}`;
};

interface SeasonRow {
  id: string;
  name: string;
  slug: string;
  status: string;
  created_at: Date;
  players_per_team: number;
  finance_rule: string | null;
  transfer_rule: string | null;
  insolvency_rule: string | null;
}

const seasonRow = async (db: Db, id: string) =>
  (
    await db<SeasonRow[]>`
      select id, name, slug, status, created_at, players_per_team, finance_rule, transfer_rule, insolvency_rule
      from seasons where id = ${id}`
  )[0] ?? null;

const previousSeason = async (db: Db, s: SeasonRow) =>
  (
    await db<SeasonRow[]>`
      select id, name, slug, status, created_at, players_per_team, finance_rule, transfer_rule, insolvency_rule
      from seasons where created_at < ${s.created_at}
        and league_id = (select league_id from seasons where id = ${s.id}) order by created_at desc limit 1`
  )[0] ?? null;

const fact = (id: string, statement: string, value: unknown, table: string): Fact => ({
  id,
  kind: "news",
  statement,
  value,
  source: { table, id },
});

async function champions(db: Db, s: SeasonRow): Promise<NewsStory | null> {
  if (s.status !== "completed") return null;
  const clock = await seasonClock(db, s.id);
  const { rows } = await standingRows(db, s.id);
  const [top, second] = rows;
  if (!top || top.played === 0 || top.withdrawn) return null;
  const titles = await db<{ id: string }[]>`
    select id from seasons where status = 'completed'
      and league_id = (select league_id from seasons where id = ${s.id})
      and created_at <= (select created_at from seasons where id = ${s.id}) order by created_at`;
  let count = 0;
  for (const t of titles) if ((await standingRows(db, t.id)).rows[0]?.team.id === top.team.id) count++;
  const margin = second ? top.points - second.points : null;
  const lead = `news:champions:${s.id}`;
  // Clubs renamed since (a takeover or rebrand) are named as they were that season, with their name
  // now, so a story read later still says who they are: "Fenmarsh Town (now Minimor Albion)".
  const current = new Map(
    (
      await db<{ id: string; name: string }[]>`select id, name from teams where id = any(${rows.map((r) => r.team.id)})`
    ).map((t) => [t.id, t.name]),
  );
  const named = (t: { id: string; name: string }) => {
    const now = current.get(t.id);
    return now && now !== t.name ? `${t.name} (now ${now})` : t.name;
  };
  const renamed = rows.filter((r) => (current.get(r.team.id) ?? r.team.name) !== r.team.name);
  const facts: Fact[] = [
    fact(
      lead,
      `${named(top.team)} are the ${s.name} champions with ${plural(top.points, "point")} from ${plural(top.played, "match", "matches")}${
        second
          ? margin === 0
            ? `, level on points with ${named(second.team)} and ahead on tie-breaks`
            : `, ${plural(margin!, "point")} clear of ${named(second.team)}`
          : ""
      }`,
      {
        team: {
          id: top.team.id,
          name: top.team.name,
          ...(renamed.length ? { nameNow: current.get(top.team.id) } : {}),
        },
        points: top.points,
        margin,
      },
      "seasons",
    ),
    fact(
      `news:champions:${s.id}:titles`,
      count === 1
        ? `It is ${top.team.name}'s first league title`
        : `It is ${top.team.name}'s ${ordinal(count)} league title`,
      { team: top.team.name, titles: count },
      "seasons",
    ),
  ];
  if (renamed.length)
    facts.push(
      fact(
        `news:champions:${s.id}:renamed`,
        `Since ${s.name}, ${plural(renamed.length, "club")} ${renamed.length === 1 ? "has" : "have"} taken a new name: ${list(renamed.map((r) => `${r.team.name} are now ${current.get(r.team.id)}`))}`,
        { renamed: renamed.map((r) => ({ was: r.team.name, now: current.get(r.team.id) })) },
        "teams",
      ),
    );
  const [scorer] = await scorers(db, s.id, 1);
  if (scorer)
    facts.push(
      fact(
        `news:champions:${s.id}:scorer`,
        `${scorer.name} of ${named(scorer.team)} finished as the ${s.name} top scorer with ${plural(scorer.goals, "goal")}`,
        { player: scorer.name, team: scorer.team.name, goals: scorer.goals },
        "matches",
      ),
    );
  // A divided season (league/divisions.ts): the other divisions' winners, and who goes up and down.
  const tables = await divisionTables(db, s.id);
  const promoted = tables ? await promotedIn(db, s.id) : 0;
  if (tables && promoted) {
    const name = new Map(rows.map((r) => [r.team.id, r.team.name]));
    const names = (ids: string[]) => {
      const xs = ids.map((id) => name.get(id)!);
      return xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0]!;
    };
    for (const [i, t] of tables.entries()) {
      const d = i + 1;
      if (d > 1)
        facts.push(
          fact(
            `news:champions:${s.id}:d${d}`,
            `${name.get(t[0]!)} won ${divisionName(d)}; ${names(t.slice(0, promoted))} are promoted to ${divisionName(d - 1)} for next season`,
            {
              division: divisionName(d),
              winner: name.get(t[0]!),
              promoted: t.slice(0, promoted).map((id) => name.get(id)),
            },
            "seasons",
          ),
        );
      if (d < tables.length)
        facts.push(
          fact(
            `news:champions:${s.id}:d${d}:relegated`,
            `${names(t.slice(-promoted))} finished in the bottom ${promoted} of ${divisionName(d)} and are relegated to ${divisionName(d + 1)} for next season`,
            { division: divisionName(d), relegated: t.slice(-promoted).map((id) => name.get(id)) },
            "seasons",
          ),
        );
    }
  }
  facts.push(...(await standingFacts(db, s.id, clock.lastRound)), ...(await raceFact(db, s.id, clock.lastRound)));
  const last = clock.kickoffs.get(clock.lastRound);
  return {
    facts,
    lead,
    priority: NEWS_PRIORITY.champions,
    publishAt: last ? championsAt(last, clock.gap) : new Date(),
    teamIds: [top.team.id],
    round: clock.lastRound,
  };
}

/** What changed about the league between the previous season and this one, in the league's terms. */
async function league(db: Db, s: SeasonRow): Promise<NewsStory | null> {
  const prev = await previousSeason(db, s);
  if (!prev) return null;
  const clubs = async (id: string) =>
    (await db<{ team_id: string }[]>`select team_id from season_teams where season_id = ${id}`).map((r) => r.team_id);
  const [now, before] = [await clubs(s.id), await clubs(prev.id)];
  const teams = await teamsAsOf(db, s.id);
  const joined = now.filter((t) => !before.includes(t)).map((t) => teams.get(t)!);
  const left = before.filter((t) => !now.includes(t)).length;
  const rounds = async (id: string) =>
    (await db<{ n: number }[]>`select count(distinct round)::int as n from fixtures where season_id = ${id}`)[0]!.n;
  const [r, rPrev] = [await rounds(s.id), await rounds(prev.id)];
  const facts: Fact[] = [];
  const lead = `news:league:${s.id}`;
  if (joined.length)
    facts.push(
      fact(
        `${lead}:joined`,
        `${list(joined.map((t) => t.name))} ${joined.length === 1 ? "joins" : "join"} the league for ${s.name}`,
        { clubs: joined.map((t) => ({ id: t.id, name: t.name, city: t.city })) },
        "season_teams",
      ),
    );
  if (r !== rPrev)
    facts.push(
      fact(
        `${lead}:rounds`,
        `${s.name} is played over ${plural(r, "round")}, ${r > rPrev ? "up" : "down"} from ${rPrev} last season`,
        { rounds: r, previous: rPrev },
        "fixtures",
      ),
    );
  if (s.players_per_team !== prev.players_per_team)
    facts.push(
      fact(
        `${lead}:squads`,
        `Matches are ${s.players_per_team}-a-side from ${s.name}, after ${prev.players_per_team}-a-side last season`,
        { playersPerTeam: s.players_per_team, previous: prev.players_per_team },
        "seasons",
      ),
    );
  if (s.finance_rule && !prev.finance_rule)
    facts.push(
      fact(
        `${lead}:money`,
        `From ${s.name}, every club runs on its own money: it earns from results, a season distribution and a finishing prize, and pays its players' wages every round`,
        { rule: s.finance_rule },
        "seasons",
      ),
    );
  if (s.finance_rule && prev.finance_rule && s.finance_rule !== prev.finance_rule)
    facts.push(
      fact(
        `${lead}:money-rules`,
        `New money rules from ${s.name}: wages and result income are now season amounts paid in equal shares over all ${plural(r, "round")}, so a longer season costs and earns clubs about the same, and finishing prizes are paid down to 10th place`,
        { rule: s.finance_rule, previous: prev.finance_rule },
        "seasons",
      ),
    );
  if (joined.length) {
    const managers = await db<{ team_id: string; name: string; model: string }[]>`
      select team_id, name, model from manager_agents where team_id = any(${joined.map((t) => t.id)})`;
    // A manager's own name with its model beside it; just the model while it has no name of its own.
    const label = (m: { name: string; model: string }) => {
      const model = teamModel(m.model)?.name;
      const own = managerName(m.name, m.model);
      return own ? (model ? `${own} (${model})` : own) : (model ?? m.name);
    };
    const by = new Map(managers.map((m) => [m.team_id, label(m)]));
    if (managers.length)
      facts.push(
        fact(
          `${lead}:managers`,
          `Each new club has its own AI manager: ${list(joined.filter((t) => by.has(t.id)).map((t) => `${by.get(t.id)} at ${t.name}`))}`,
          { managers: Object.fromEntries(joined.map((t) => [t.name, by.get(t.id) ?? null])) },
          "manager_agents",
        ),
      );
  }
  if (s.transfer_rule && !prev.transfer_rule)
    facts.push(
      fact(
        `${lead}:transfers`,
        `A transfer window now opens before each season, when clubs can buy and sell players for fees`,
        { rule: s.transfer_rule },
        "seasons",
      ),
    );
  if (s.insolvency_rule && !prev.insolvency_rule)
    facts.push(
      fact(
        `${lead}:bankruptcy`,
        `From ${s.name}, a club that can't pay a round's wages is declared bankrupt and withdrawn for the rest of the season; its remaining fixtures are walkovers`,
        { rule: s.insolvency_rule },
        "seasons",
      ),
    );
  // divisions/1: the league splits into divisions (the first divided season).
  const split = await divisionsFacts(db, s, prev, lead);
  facts.push(...split);
  if (!facts.length) return null;
  const divisions = split.length ? (split[0]!.value as { divisions: number }).divisions : 0;
  facts.unshift(
    fact(
      lead,
      divisions
        ? `The league splits into ${divisions} divisions of ${now.length / divisions} clubs from ${s.name}`
        : now.length !== before.length
          ? `The league ${now.length > before.length ? "expands" : "shrinks"} from ${before.length} to ${now.length} clubs for ${s.name}`
          : `The league confirms changes for ${s.name}`,
      { clubs: now.length, previous: before.length, left, ...(divisions ? { divisions } : {}) },
      "seasons",
    ),
  );
  const clock = await seasonClock(db, prev.id);
  return {
    facts,
    lead,
    priority: now.length > before.length || divisions ? 90 : NEWS_PRIORITY.league,
    publishAt: inCycle(await seasonEnd(db, prev.id), 75, clock.gap, s.created_at),
    teamIds: joined.map((t) => t.id),
    round: 1,
  };
}

/**
 * The facts of a league splitting into divisions (divisions/1), for its first divided season: who is in
 * each division and why (last season's final places, when that's how they were split), the format,
 * promotion and relegation, and who is champion. Empty unless this season is divided and the last wasn't.
 */
async function divisionsFacts(db: Db, s: SeasonRow, prev: SeasonRow, lead: string): Promise<Fact[]> {
  const division = await seasonDivisions(db, s.id);
  if (!division.size || (await seasonDivisions(db, prev.id)).size) return [];
  const teams = await teamsAsOf(db, s.id);
  const { rows: last } = await standingRows(db, prev.id);
  const place = new Map(last.map((r, i) => [r.team.id, i + 1]));
  const count = Math.max(...division.values());
  const size = division.size / count;
  const promoted = await promotedIn(db, s.id);
  const out: Fact[] = [];
  for (let d = 1; d <= count; d++) {
    const ids = [...division].filter(([, x]) => x === d).map(([id]) => id);
    ids.sort((a, b) => (place.get(a) ?? 99) - (place.get(b) ?? 99));
    const places = ids.map((id) => place.get(id) ?? 0).sort((a, b) => a - b);
    const from = (d - 1) * size + 1;
    // Only when the split followed last season's table exactly.
    const byTable = places.every((p, i) => p === from + i);
    out.push(
      fact(
        `${lead}:division:${d}`,
        `${divisionName(d)} is ${list(ids.map((id) => teams.get(id)!.name))}${byTable ? `: the clubs who finished ${ordinal(from)} to ${ordinal(from + size - 1)} in ${prev.name}` : ""}`,
        {
          divisions: count,
          division: d,
          name: divisionName(d),
          clubs: ids.map((id) => ({ name: teams.get(id)!.name, lastSeason: place.get(id) ?? null })),
        },
        "season_teams",
      ),
    );
  }
  out.push(
    fact(
      `${lead}:format`,
      `Each division plays its own home-and-away round robin: every club meets the other ${size - 1} clubs in its division twice, and clubs in different divisions don't meet`,
      { clubsPerDivision: size },
      "fixtures",
    ),
    fact(
      `${lead}:title`,
      `The ${divisionName(1)} winner is the league champion; prize money is paid by place across all ${division.size} clubs, so the ${divisionName(2)} winner is paid as ${ordinal(size + 1)}`,
      { champion: divisionName(1) },
      "seasons",
    ),
  );
  if (promoted)
    out.push(
      fact(
        `${lead}:promotion`,
        `At the end of each season the bottom ${promoted} clubs of ${divisionName(1)} are relegated to ${divisionName(2)}, and the top ${promoted} of ${divisionName(2)} are promoted in their place`,
        { promoted, relegated: promoted },
        "leagues",
      ),
    );
  return out;
}

async function takeover(db: Db, s: SeasonRow, teamId: string): Promise<NewsStory | null> {
  const [i] = await db<{ name: string; memo: string; takeover_of_season_id: string; created_at: Date }[]>`
    select name, memo, takeover_of_season_id, created_at from team_identities
    where team_id = ${teamId} and from_season_id = ${s.id} and reason = 'takeover'`;
  if (!i) return null;
  const from = await seasonRow(db, i.takeover_of_season_id);
  const old = (await teamsAsOf(db, i.takeover_of_season_id)).get(teamId);
  const [w] = await db<{ effective_round: number }[]>`
    select effective_round from club_withdrawals where season_id = ${i.takeover_of_season_id} and team_id = ${teamId}`;
  const [cap] = await db<{ amount: string }[]>`
    select amount::text from club_ledger where key = ${`takeover:${i.takeover_of_season_id}:${teamId}`}`;
  const lead = `news:takeover:${s.id}:${teamId}`;
  const facts: Fact[] = [
    fact(
      lead,
      `${old?.name ?? "The club"} ${old ? "have" : "has"} been taken over by new owners and will play ${s.name} as ${i.name}`,
      { from: old?.name ?? null, to: i.name },
      "team_identities",
    ),
    fact(
      `${lead}:why`,
      `${old?.name ?? i.name} withdrew from ${from?.name ?? "last season"}${w ? ` before round ${w.effective_round}` : ""} after failing to pay their players' wages`,
      { round: w?.effective_round ?? null },
      "club_withdrawals",
    ),
    fact(
      `${lead}:kept`,
      `${i.name} keep their place in the league, their squad, their manager and their honours`,
      {},
      "team_identities",
    ),
  ];
  if (cap)
    facts.push(
      fact(
        `${lead}:capital`,
        `The new owners put in ${formatCredits(Number(cap.amount))} of fresh capital`,
        { capital: Number(cap.amount) },
        "club_ledger",
      ),
    );
  const prev = await previousSeason(db, s);
  const gap = prev ? (await seasonClock(db, prev.id)).gap : 240;
  return {
    facts,
    lead,
    priority: NEWS_PRIORITY.takeover,
    publishAt: inCycle(prev ? await seasonEnd(db, prev.id) : null, 80, gap, i.created_at),
    teamIds: [teamId],
    round: 1,
  };
}

async function withdrawal(db: Db, s: SeasonRow, teamId: string): Promise<NewsStory | null> {
  const [w] = await db<{ effective_round: number; reason: string; declared_at: Date }[]>`
    select effective_round, reason, declared_at from club_withdrawals where season_id = ${s.id} and team_id = ${teamId}`;
  if (!w) return null;
  const team = (await teamsAsOf(db, s.id)).get(teamId)!;
  const [left] = await db<{ n: number }[]>`
    select count(*)::int as n from fixtures where season_id = ${s.id} and round >= ${w.effective_round}
      and ${teamId}::uuid in (home_team_id, away_team_id)`;
  const lead = `news:withdrawal:${s.id}:${teamId}`;
  const facts: Fact[] = [
    fact(
      lead,
      `${team.name} have been declared bankrupt and withdrawn from ${s.name} before round ${w.effective_round}`,
      { team: team.name, round: w.effective_round },
      "club_withdrawals",
    ),
    fact(`${lead}:reason`, w.reason.replace(/\.$/, ""), { reason: w.reason }, "club_withdrawals"),
    fact(
      `${lead}:fixtures`,
      `${possessive(team.name)} remaining ${plural(left!.n, "fixture")} ${left!.n === 1 ? "is a walkover" : "are walkovers"}: each opponent is awarded 3 points, with no goals`,
      { fixtures: left!.n },
      "fixtures",
    ),
    fact(
      `${lead}:record`,
      `${possessive(team.name)} results so far stand, but they finish bottom and can't win the title or a prize`,
      {},
      "club_withdrawals",
    ),
  ];
  if (w.effective_round > 1) facts.push(...(await standingFacts(db, s.id, w.effective_round - 1)));
  const clock = await seasonClock(db, s.id);
  const prevKick = clock.kickoffs.get(w.effective_round - 1);
  return {
    facts,
    lead,
    priority: NEWS_PRIORITY.withdrawal,
    // The check runs as soon as the previous round is over: just after its round piece.
    publishAt: inCycle(
      prevKick ? new Date(prevKick.getTime() + MATCH_MINUTES * 60_000) : null,
      45,
      clock.gap,
      w.declared_at,
    ),
    teamIds: [teamId],
    round: w.effective_round,
  };
}

const possessive = (name: string) => (name.endsWith("s") ? `${name}'` : `${name}'s`);

async function windowRow(db: Db, seasonId: string, kind: "preseason" | "midseason" = "preseason") {
  return (
    await db<{ id: string; closed_at: Date | null; deadline: Date; effective_round: number }[]>`
      select id, closed_at, deadline, effective_round from transfer_windows
      where season_id = ${seasonId} and kind = ${kind} and phase = 'closed'`
  )[0];
}

async function transfers(
  db: Db,
  s: SeasonRow,
  kind: "preseason" | "midseason" = "preseason",
): Promise<NewsStory | null> {
  const w = await windowRow(db, s.id, kind);
  if (!w) return null;
  const mid = kind === "midseason";
  const windowName = mid ? `${s.name} midseason transfer window` : `${s.name} transfer window`;
  const deals = await db<
    {
      id: string;
      player: string;
      position: string;
      seller: string;
      buyer: string;
      fee: string;
      counter: string | null;
    }[]
  >`
    select b.id, p.name as player, p.position, b.seller_team_id as seller, b.buyer_team_id as buyer,
      coalesce(b.agreed_fee, b.fee)::text as fee, b.counter_fee::text as counter
    from transfer_bids b join players p on p.id = b.player_id
    where b.window_id = ${w.id} and b.status = 'completed' order by coalesce(b.agreed_fee, b.fee) desc, p.name`;
  const statuses = await db<{ status: string; n: number }[]>`
    select status, count(*)::int as n from transfer_bids where window_id = ${w.id} group by status`;
  const count = (s: string) => statuses.find((x) => x.status === s)?.n ?? 0;
  const offers = statuses.reduce((a, x) => a + x.n, 0);
  const outcomes = [
    [count("completed"), "completed"],
    [count("rejected"), "turned down"],
    [count("withdrawn"), "dropped by the bidder after a counter-offer"],
    [count("outbid"), "beaten by a rival offer"],
    [count("lapsed"), "left unanswered"],
    [count("failed"), "fell through at the last check"],
  ].filter(([n]) => Number(n) > 0) as Array<[number, string]>;
  const teams = await teamsAsOf(db, s.id);
  const name = (id: string) => teams.get(id)?.name ?? "another club";
  const total = deals.reduce((a, d) => a + Number(d.fee), 0);
  const lead = `news:transfers:${s.id}${mid ? ":midseason" : ""}`;
  const facts: Fact[] = [
    fact(
      lead,
      deals.length
        ? `The ${windowName} has closed with ${plural(deals.length, "completed transfer")} worth ${formatCredits(total)} in all${mid ? `; the players turn out for their new clubs from round ${w.effective_round}` : ""}`
        : `The ${windowName} has closed without a completed transfer`,
      {
        deals: deals.length,
        total,
        top: deals[0]
          ? {
              player: deals[0].player,
              to: name(deals[0].buyer),
              from: name(deals[0].seller),
              fee: formatCredits(Number(deals[0].fee)),
            }
          : null,
      },
      "transfer_windows",
    ),
    ...(offers
      ? [
          fact(
            `${lead}:offers`,
            `Clubs made ${plural(offers, "offer")} in the window: ${list(outcomes.map(([n, what]) => `${n} ${what}`))}`,
            Object.fromEntries(statuses.map((x) => [x.status, x.n])),
            "transfer_bids",
          ),
        ]
      : []),
    ...deals.map((d) =>
      fact(
        `${lead}:deal:${d.id}`,
        `${d.player} moves from ${name(d.seller)} to ${name(d.buyer)} for ${formatCredits(Number(d.fee))}${d.counter ? `, the fee ${name(d.seller)} asked for in a counter-offer` : ""}`,
        {
          player: d.player,
          position: d.position,
          from: name(d.seller),
          to: name(d.buyer),
          fee: Number(d.fee),
          countered: !!d.counter,
        },
        "transfer_bids",
      ),
    ),
  ];
  // The managers' recorded reasons, attributed by name: why each deal was made and accepted, and why
  // the biggest offers were turned down (a club keeping its player is news too).
  for (const d of await completedDeals(db, { windowId: w.id })) {
    facts.push(
      fact(
        `${lead}:why:${d.id}`,
        `${d.buyer.manager ?? `${possessive(d.to.name)} manager`} gave this reason for signing ${d.player.name}: ${d.buyer.reason.replace(/\.$/, "")}`,
        { manager: d.buyer.manager, reason: d.buyer.reason },
        "transfer_bids",
      ),
    );
    if (d.seller.reason)
      facts.push(
        fact(
          `${lead}:sold:${d.id}`,
          `${d.seller.manager ?? `${possessive(d.from.name)} manager`} agreed to sell: ${d.seller.reason.replace(/\.$/, "")}`,
          { manager: d.seller.manager, reason: d.seller.reason },
          "transfer_bids",
        ),
      );
  }
  const refused = await db<
    {
      id: string;
      player: string;
      seller: string;
      buyer: string;
      fee: string;
      reason: string | null;
      manager: string | null;
    }[]
  >`
    select b.id, p.name as player, b.seller_team_id as seller, b.buyer_team_id as buyer, b.fee::text, b.seller_reason as reason,
      (select name from manager_agents m where m.team_id = b.seller_team_id) as manager
    from transfer_bids b join players p on p.id = b.player_id
    where b.window_id = ${w.id} and b.status = 'rejected' and b.seller_reason is not null
    order by b.fee desc, p.name limit 3`;
  for (const r of refused)
    facts.push(
      fact(
        `${lead}:kept:${r.id}`,
        `${name(r.seller)} turned down ${formatCredits(Number(r.fee))} from ${name(r.buyer)} for ${r.player}. ${r.manager ?? `${possessive(name(r.seller))} manager`} gave this reason: ${tidyCredits(unquote(r.reason!)).replace(/\.$/, "")}`,
        { player: r.player, fee: Number(r.fee), manager: r.manager },
        "transfer_bids",
      ),
    );
  const prev = await previousSeason(db, s);
  const gap = prev ? (await seasonClock(db, prev.id)).gap : 240;
  return {
    facts,
    lead,
    priority: transferPriority(
      deals.map((d) => Number(d.fee)),
      await recordFeeBefore(db, w.id),
    ),
    publishAt: mid
      ? (w.closed_at ?? w.deadline)
      : newsAt(w.closed_at ?? w.deadline, prev ? await seasonEnd(db, prev.id) : null, 90, gap),
    teamIds: [...new Set(deals.flatMap((d) => [d.buyer, d.seller]))],
    round: w.effective_round,
  };
}

async function finances(db: Db, s: SeasonRow): Promise<NewsStory | null> {
  if (!s.finance_rule) return null;
  const w = s.transfer_rule ? await windowRow(db, s.id) : null;
  if (s.transfer_rule && !w) return null; // after the window, when the squads and cash are settled
  const teams = await teamsAsOf(db, s.id);
  const ids = (await db<{ team_id: string }[]>`select team_id from season_teams where season_id = ${s.id}`).map(
    (r) => r.team_id,
  );
  const clubs: Array<{ id: string; name: string; cash: number; wages: number; rounds: number }> = [];
  for (const id of ids) {
    const p = await clubPosition(db, s.id, id);
    if (p)
      clubs.push({ id, name: teams.get(id)!.name, cash: p.balance, wages: p.payrollPerRound, rounds: p.roundsToPay });
  }
  if (!clubs.length) return null;
  clubs.sort((a, b) => b.cash - a.cash || a.name.localeCompare(b.name));
  const lead = `news:finances:${s.id}`;
  const richest = clubs[0]!;
  const tightest = [...clubs].sort((a, b) => a.cash / a.wages - b.cash / b.wages)[0]!;
  const facts: Fact[] = [
    fact(
      lead,
      `${richest.name} go into ${s.name} with the most money: ${formatCredits(richest.cash)}`,
      { team: richest.name, cash: richest.cash },
      "club_ledger",
    ),
    ...clubs.map((c) =>
      fact(
        `${lead}:${c.id}`,
        `${c.name} start ${s.name} with ${formatCredits(c.cash)} and a wage bill of ${formatCredits(c.wages)} a round`,
        { team: c.name, cash: c.cash, wagesPerRound: c.wages, rounds: c.rounds },
        "club_ledger",
      ),
    ),
    fact(
      `${lead}:runway`,
      `${tightest.name} have the least room: their money covers ${plural(Math.floor(tightest.cash / Math.max(1, tightest.wages)), "round")} of wages without further income`,
      { team: tightest.name },
      "club_ledger",
    ),
  ];
  const prev = await previousSeason(db, s);
  const gap = prev ? (await seasonClock(db, prev.id)).gap : 240;
  const happened = w
    ? new Date((w.closed_at ?? w.deadline).getTime() + 20 * 60_000 * Math.min(1, gap / 240))
    : s.created_at;
  return {
    facts,
    lead,
    priority: NEWS_PRIORITY.finances,
    publishAt: newsAt(happened, prev ? await seasonEnd(db, prev.id) : null, 110, gap),
    teamIds: [],
    round: 1,
  };
}

const POSITION: Record<string, string> = { GK: "goalkeeper", DF: "defender", MF: "midfielder", FW: "forward" };

async function retirements(db: Db, s: SeasonRow): Promise<NewsStory | null> {
  const prev = await previousSeason(db, s);
  if (!prev) return null;
  const seasonNo = Number(/(\d+)$/.exec(s.slug)?.[1] ?? Number.NaN);
  const gone = await db<{ id: string; name: string; team_id: string; born_season: number | null; position: string }[]>`
    select id, name, team_id, born_season, position from players where retired_season_id = ${prev.id} order by team_id, name`;
  if (!gone.length) return null;
  const grads = await db<
    { id: string; name: string; team_id: string; born_season: number | null; position: string; shirt_number: number }[]
  >`
    select id, name, team_id, born_season, position, shirt_number from players where academy_season_id = ${prev.id}
    order by team_id, shirt_number`;
  const teams = await teamsAsOf(db, prev.id);
  const now = await teamsAsOf(db, s.id);
  const record = async (playerId: string) =>
    (
      await db<{ seasons: number; goals: number }[]>`
        select (select count(*)::int from player_registrations r where r.player_id = ${playerId}) as seasons,
          (select count(*)::int from matches m cross join lateral jsonb_array_elements(m.events) e
           where m.status = 'completed' and e->>'type' = 'goal' and e->>'scorerId' = ${playerId}
             and coalesce((e->>'ownGoal')::boolean, false) = false) as goals`
    )[0]!;
  // A club renamed since (a takeover or rebrand) is named as it was, with its name now, so the story
  // can tie a retiree to the club its graduate joins: "Thistlewick Lanterns' (now Haiku Harbour FC) forward".
  const club = (teamId: string) => {
    const was = teams.get(teamId)?.name;
    const is = now.get(teamId)?.name;
    if (!was) return "a club's";
    return is && is !== was ? `${possessive(was)} (now ${is})` : possessive(was);
  };
  const lead = `news:retirements:${s.id}`;
  const facts: Fact[] = [
    fact(
      lead,
      `${plural(gone.length, "player")} ${gone.length === 1 ? "has" : "have"} retired after ${prev.name}, and ${plural(grads.length, "academy graduate")} ${grads.length === 1 ? "steps" : "step"} up to replace them`,
      { retired: gone.length, graduates: grads.length },
      "players",
    ),
  ];
  for (const p of gone) {
    const r = await record(p.id);
    // The age they retire at: the age they would have been this season.
    const age = Number.isFinite(seasonNo) && p.born_season != null ? seasonNo - p.born_season : null;
    facts.push(
      fact(
        `${lead}:retired:${p.id}`,
        `${p.name}, ${club(p.team_id)} ${POSITION[p.position] ?? "player"}, retires${age !== null ? ` at ${age}` : ""} after ${plural(r.seasons, "season")} in the league, with ${plural(r.goals, "league goal")}`,
        {
          player: p.name,
          age,
          seasons: r.seasons,
          goals: r.goals,
          club: teams.get(p.team_id)?.name ?? null,
          clubNow: now.get(p.team_id)?.name ?? null,
        },
        "players",
      ),
    );
  }
  for (const g of grads)
    facts.push(
      fact(
        `${lead}:graduate:${g.id}`,
        `${now.get(g.team_id)?.name ?? "A club"} promote ${g.name}${Number.isFinite(seasonNo) && g.born_season != null ? `, ${seasonNo - g.born_season},` : ""} a ${POSITION[g.position] ?? "player"} from their academy, who takes the number ${g.shirt_number} shirt`,
        { player: g.name, shirt: g.shirt_number },
        "players",
      ),
    );
  const clock = await seasonClock(db, prev.id);
  return {
    facts,
    lead,
    priority: NEWS_PRIORITY.retirements,
    publishAt: inCycle(await seasonEnd(db, prev.id), 85, clock.gap, s.created_at),
    teamIds: [...new Set(gone.map((p) => p.team_id))],
    round: 1,
  };
}

/**
 * Operator: writes a published news story again from its current facts (e.g. after a fix to them).
 * The old version is withdrawn (rejected, kept for audit), its run is set aside, and the job is
 * queued again. Returns how many published versions were withdrawn.
 */
export async function rewriteNews(db: Db, subject: NewsSubject): Promise<number> {
  return rewriteByKey(db, {
    jobKind: NEWS_JOB,
    key: newsKey(subject),
    payload: { ...subject, notBefore: new Date().toISOString() },
  });
}

/** The facts and placement of one news story, or null when there's nothing to report. */
export async function newsStory(db: Db, subject: NewsSubject): Promise<NewsStory | null> {
  const s = await seasonRow(db, subject.seasonId);
  if (!s) return null;
  switch (subject.topic) {
    case "champions":
      return champions(db, s);
    case "league":
      return league(db, s);
    case "takeover":
      return subject.teamId ? takeover(db, s, subject.teamId) : null;
    case "withdrawal":
      return subject.teamId ? withdrawal(db, s, subject.teamId) : null;
    case "transfers":
      return transfers(db, s, subject.window ?? "preseason");
    case "finances":
      return finances(db, s);
    case "retirements":
      return retirements(db, s);
  }
}

/**
 * Enqueues the news due in the newest two seasons (call every scheduler tick; idempotent by key).
 * The job itself decides whether there's a story (e.g. a season with no changes gets no league news).
 */
export async function enqueueNews(db: Db): Promise<number> {
  // Per league that is playing or has just concluded; an archived league's news is history.
  const seasons = await db<
    { id: string; status: string; window_closed: boolean; midseason_closed: boolean; newest: boolean }[]
  >`
    select id, status, window_closed, midseason_closed, rank = 1 as newest from (
      select s.id, s.status, s.created_at,
        exists (select 1 from transfer_windows w where w.season_id = s.id and w.kind = 'preseason' and w.phase = 'closed') as window_closed,
        exists (select 1 from transfer_windows w where w.season_id = s.id and w.kind = 'midseason' and w.phase = 'closed') as midseason_closed,
        row_number() over (partition by s.league_id order by s.created_at desc) as rank
      from seasons s join leagues l on l.id = s.league_id where l.status in ('active', 'concluded')) x
    where rank <= 2 order by created_at desc`;
  const subjects: NewsSubject[] = [];
  for (const s of seasons) {
    if (s.status === "completed") subjects.push({ topic: "champions", seasonId: s.id });
    if (s.newest) subjects.push({ topic: "league", seasonId: s.id }, { topic: "retirements", seasonId: s.id });
    if (s.window_closed) subjects.push({ topic: "transfers", seasonId: s.id }, { topic: "finances", seasonId: s.id });
    if (s.midseason_closed) subjects.push({ topic: "transfers", seasonId: s.id, window: "midseason" });
    for (const w of await db<{ team_id: string }[]>`select team_id from club_withdrawals where season_id = ${s.id}`)
      subjects.push({ topic: "withdrawal", seasonId: s.id, teamId: w.team_id });
    for (const t of await db<{ team_id: string }[]>`
      select team_id from team_identities where from_season_id = ${s.id} and reason = 'takeover'`)
      subjects.push({ topic: "takeover", seasonId: s.id, teamId: t.team_id });
  }
  // A season without a finance rule has no finances story; without a window, no round-up (the job skips).
  for (const subject of subjects)
    await enqueue(db, { kind: NEWS_JOB, key: newsKey(subject), payload: { ...subject }, maxAttempts: 3 });
  return subjects.length;
}
