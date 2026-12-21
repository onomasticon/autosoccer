/**
 * Fan lore (lore/1, #204): what a league's voices remember and keep coming back to, from the record.
 *
 * - Cult heroes: a player who isn't their club's leading scorer but has scored the winning goal in
 *   CULT_HERO_WINNERS one-goal wins this season. The club's fan channel adopts them and gives them a
 *   nickname, which sticks: later posts about them can use it.
 * - Running jokes: a club on a run of RUN_MIN or more league draws, or matches without scoring. The
 *   league's satire voice names the run and comes back to it as it grows, and once more when it ends.
 *
 * Lore is opinion resting on a recorded statement (its basis); it's labelled as what it is and never
 * stated as fact. Runs inside a round's processing, after club news, within the same budget.
 */
import type { EditorialFacts, Fact, PostFormat, PostLabel } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { stream } from "../cast/persona.ts";
import { type RoundMatch, roundMatches } from "./events.ts";
import type { StoryWriter } from "./model-writer.ts";
import { type Outlet, outletsFor, voiceOf } from "./outlets.ts";
import { publishPost } from "./publish.ts";
import type { Role, WriteSpec } from "./writer.ts";

export const LORE_RULE = "lore/1";
export const CULT_HERO_WINNERS = 2;
/** Season 2 (0.98 goals a match, about half of them draws) had 5 runs this long, and 23 of three. */
export const RUN_MIN = 4;
/** Most lore posts in a round (within the round's overall budget). */
export const LORE_MAX = 2;

const NICKNAMES = ["the Decider", "the Clincher", "the Difference", "the Matchwinner", "the Closer", "the Tiebreaker"];
const JOKES = {
  draws: [
    "the Draw Specialists",
    "Honours Even",
    "the Stalemate Society",
    "the Point Collectors",
    "the Share-the-Spoils Club",
    "the Level Pegging Collective",
  ],
  goalless: [
    "the Goal Drought",
    "the Search for a Goal",
    "the Blank Run",
    "the Missing Net",
    "the Great Goal Hunt",
    "the Empty Column",
  ],
} as const;
type Run = keyof typeof JOKES;

const surname = (n: string) => n.split(" ").at(-1) ?? n;
export const possessive = (n: string) => (n.endsWith("s") ? `${n}'` : `${n}'s`);
const choose = <T>(xs: readonly T[], seed: string) => xs[Math.floor(stream(`lore/1:${seed}`)() * xs.length)]!;

export function nicknameFor(playerId: string, name: string): string {
  return `${surname(name)} ${choose(NICKNAMES, playerId)}`;
}

/** A club's results so far this season, oldest first. */
async function results(db: Db, seasonId: string, round: number) {
  const by = new Map<
    string,
    Array<{
      round: number;
      result: "W" | "D" | "L";
      scored: number;
      opponent: string;
      match: RoundMatch;
      side: "home" | "away";
    }>
  >();
  for (let n = 1; n <= round; n++)
    for (const m of await roundMatches(db, seasonId, n))
      for (const [side, other] of [
        ["home", "away"],
        ["away", "home"],
      ] as const) {
        const s = m[side];
        const o = m[other];
        const list = by.get(s.teamId) ?? [];
        list.push({
          round: n,
          result: s.score > o.score ? "W" : s.score < o.score ? "L" : "D",
          scored: s.score,
          opponent: o.teamId,
          match: m,
          side,
        });
        by.set(s.teamId, list);
      }
  return by;
}

/** The scorer of a one-goal win's winning goal (the goal that put the side one ahead for good). */
export function winningScorer(m: RoundMatch, side: "home" | "away"): string | null {
  const other = side === "home" ? "away" : "home";
  if (m[side].score !== m[other].score + 1) return null;
  const g = m.events.find(
    (e) =>
      e.type === "goal" &&
      e.side === side &&
      (e as { score?: { home: number; away: number } }).score?.[side] === m[other].score + 1,
  ) as { scorerId?: string | null; ownGoal?: boolean } | undefined;
  return g && !g.ownGoal && g.scorerId ? g.scorerId : null;
}

function streak(list: Array<{ result: string; scored: number }>, run: Run): number {
  let n = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    const r = list[i]!;
    if (run === "draws" ? r.result === "D" : r.scored === 0) n++;
    else break;
  }
  return n;
}

interface LoreAction {
  weight: number;
  role: Role;
  outlet: Outlet;
  teamId: string;
  team: string;
  player: string;
  fact: Fact;
  lore: { title: string; run?: number };
  format: PostFormat;
  label: PostLabel;
  /** Applied once the post is published (or skipped). */
  commit: () => Promise<void>;
  key: string;
}

export async function processLore(
  db: Db,
  opts: {
    seasonId: string;
    round: number;
    writer: StoryWriter;
    spoken: Set<string>;
    budget: number;
    asOf: Date;
    now: Date;
  },
): Promise<Array<{ slug: string; outlet: string; role: Role }>> {
  const { seasonId, round } = opts;
  const [league] = await db<{ league_id: string }[]>`select league_id from seasons where id = ${seasonId}`;
  if (!league) return [];
  const outlets = await outletsFor(db, seasonId);
  const satire =
    outlets.find((o) => o.kind === "satire" && o.team_id === null) ?? outlets.find((o) => o.kind === "satire");
  const names = new Map(
    (
      await db<{ id: string; name: string }[]>`
        select t.id, t.name from teams t join season_teams st on st.team_id = t.id where st.season_id = ${seasonId}`
    ).map((t) => [t.id, t.name]),
  );
  const byTeam = await results(db, seasonId, round);
  const actions: LoreAction[] = [];
  /** Running-joke names given out this round (saved after the loop). */
  const named = new Set<string>();

  for (const [teamId, list] of byTeam) {
    const last = list.at(-1);
    if (!last || last.round !== round) continue; // didn't play this round
    const team = names.get(teamId) ?? "";

    // Cult heroes: this round's winner, with enough winners this season, who isn't the top scorer.
    const scorer = winningScorer(last.match, last.side);
    const channel = outlets.find((o) => o.team_id === teamId && o.kind === "fan-channel");
    if (scorer && channel) {
      const winners = list.filter((r) => winningScorer(r.match, r.side) === scorer).length;
      const goals = new Map<string, number>();
      for (const r of list)
        for (const e of r.match.events)
          if (e.type === "goal" && e.side === r.side && !e.ownGoal && e.scorerId)
            goals.set(e.scorerId, (goals.get(e.scorerId) ?? 0) + 1);
      const mine = goals.get(scorer) ?? 0;
      const top = Math.max(...goals.values());
      const [p] = await db<{ name: string }[]>`
        select name from players where id = ${scorer} and team_id = ${teamId} and retired_season_id is null`;
      const [known] = await db<{ id: string }[]>`
        select id from lore where league_id = ${league.league_id} and kind = 'cult-hero' and subject_id = ${scorer}`;
      if (p && !known && winners >= CULT_HERO_WINNERS && mine < top) {
        const title = nicknameFor(scorer, p.name);
        const basis = `${p.name} has scored the winning goal in ${winners} one-goal wins for ${team} this season, without being the club's leading scorer`;
        const key = `lore/1:cult-hero:${league.league_id}:${scorer}`;
        actions.push({
          weight: 100,
          role: "cult-hero",
          outlet: channel,
          teamId,
          team,
          player: p.name,
          fact: {
            id: `lore:cult-hero:${seasonId}:${scorer}`,
            kind: "stat",
            statement: basis,
            value: { winners, goals: mine },
            source: { table: "matches", id: last.match.matchId },
          },
          lore: { title },
          format: "reaction",
          label: "opinion",
          key,
          commit: async () => {
            await db`insert into lore (league_id, season_id, kind, subject_kind, subject_id, team_id, title, basis, outlet_id, started_round, last_round, dedupe_key)
              values (${league.league_id}, ${seasonId}, 'cult-hero', 'player', ${scorer}, ${teamId}, ${title}, ${basis}, ${channel.id}, ${round}, ${round}, ${key})
              on conflict (dedupe_key) do nothing`;
          },
        });
      }
    }

    // Running jokes: draws and goalless runs, from the satire voice.
    if (!satire) continue;
    // One running joke per club at a time; a run of goalless draws is a goalless joke.
    let joking = (
      await db<{ n: number }[]>`
        select count(*)::int as n from lore where team_id = ${teamId} and kind = 'running-joke' and status = 'active'`
    )[0]!.n;
    for (const run of ["goalless", "draws"] as const) {
      const n = streak(list, run);
      const [active] = await db<{ id: string; title: string; run_length: number; last_round: number }[]>`
        select id, title, run_length, last_round from lore
        where team_id = ${teamId} and kind = 'running-joke' and run = ${run} and status = 'active'`;
      const opponent = names.get(last.opponent) ?? "";
      if (active && n === 0 && active.last_round < round) {
        const len = active.run_length;
        const how = last.result === "W" ? "a win" : last.result === "L" ? "a defeat" : "a draw";
        const basis =
          run === "draws"
            ? `${possessive(team)} run of ${len} league draws ended with ${how} against ${opponent}`
            : `${team} scored against ${opponent}, ending a run of ${len} league matches without a goal`;
        actions.push({
          weight: 80,
          role: "running-joke-ends",
          outlet: satire,
          teamId,
          team,
          player: "",
          fact: {
            id: `lore:end:${active.id}`,
            kind: "form",
            statement: basis,
            value: { run, length: len },
            source: { table: "matches", id: last.match.matchId },
          },
          lore: { title: active.title, run: len },
          format: "satire",
          label: "satire",
          key: `lore/1:end:${active.id}`,
          commit: async () => {
            await db`update lore set status = 'ended', ended_round = ${round}, last_round = ${round}, updated_at = now()
              where id = ${active.id} and status = 'active'`;
          },
        });
      } else if (n >= RUN_MIN && (active || joking === 0)) {
        joking++;
        // A name no other club in the league is wearing.
        const taken = new Set(
          (
            await db<{ title: string }[]>`
              select title from lore where league_id = ${league.league_id} and kind = 'running-joke' and status = 'active'`
          ).map((x) => x.title),
        );
        const free = JOKES[run].filter((j) => !taken.has(j) && !named.has(j));
        const title =
          active?.title ??
          (free.length
            ? choose(free, `${teamId}:${run}:${seasonId}:${round - n + 1}`)
            : `${team}, ${choose(JOKES[run], `${teamId}:${run}`)}`);
        named.add(title);
        const basis =
          run === "draws"
            ? `${team} have drawn their last ${n} league matches`
            : `${team} have gone ${n} league matches without scoring`;
        // Stable across retries: the run's start and its length.
        const key = `lore/1:run:${teamId}:${run}:${seasonId}:${round - n + 1}:${n}`;
        actions.push({
          weight: active ? 40 + n : 60 + n,
          role: "running-joke",
          outlet: satire,
          teamId,
          team,
          player: "",
          fact: {
            id: `lore:run:${teamId}:${run}:${round}`,
            kind: "form",
            statement: basis,
            value: { run, length: n },
            source: { table: "matches", id: last.match.matchId },
          },
          lore: { title, run: n },
          format: "satire",
          label: "satire",
          key,
          commit: async () => {
            if (active)
              await db`update lore set run_length = ${n}, last_round = ${round}, basis = ${basis}, updated_at = now() where id = ${active.id}`;
            else
              await db`insert into lore (league_id, season_id, kind, subject_kind, subject_id, team_id, title, basis, run, run_length, outlet_id, started_round, last_round, dedupe_key)
                values (${league.league_id}, ${seasonId}, 'running-joke', 'team', ${teamId}, ${teamId}, ${title}, ${basis}, ${run}, ${n}, ${satire.id}, ${round}, ${round}, ${`lore/1:run:${teamId}:${run}:${seasonId}:${round - n + 1}`})
                on conflict (dedupe_key) do nothing`;
          },
        });
      }
    }
  }

  // Lore is remembered whether or not a post fits this round; posts come in weight order.
  actions.sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key));
  for (const a of actions) await a.commit();
  const out: Array<{ slug: string; outlet: string; role: Role }> = [];
  const max = Math.min(LORE_MAX, opts.budget);
  for (const a of actions) {
    if (out.length >= max) break;
    if (opts.spoken.has(a.outlet.id)) continue;
    const knowledge: EditorialFacts = {
      contract: "editorial-facts/1",
      seasonId,
      matchId: null,
      generatedFrom: { resultFinalHash: null, standingsAfterRound: round },
      match: null,
      facts: [a.fact],
    };
    const spec: WriteSpec = {
      role: a.role,
      key: `${a.outlet.id}:${a.key}`,
      player: a.player,
      team: a.team,
      opponent: "",
      result: "D",
      goalsFor: 0,
      goalsAgainst: 0,
      goalsBefore: 0,
      replacements: [],
      outletName: a.outlet.name,
      facts: { event: a.fact },
      lore: a.lore,
    };
    const written = await opts.writer.write(spec, {
      seasonId,
      outlet: { id: a.outlet.id, name: a.outlet.name, kind: a.outlet.kind },
      ...(await voiceOf(db, a.outlet, [a.teamId])),
      format: a.format,
      label: a.label,
      knowledge,
    });
    const res = await publishPost(db, {
      outletId: a.outlet.id,
      authorPersonId: a.outlet.host,
      format: a.format,
      label: a.label,
      draft: written.draft,
      knowledge,
      fixtureIds: [],
      knowledgeAsOf: opts.asOf,
      publishedAt: opts.now > opts.asOf ? opts.now : opts.asOf,
      prediction: null,
      writer: written.writer,
      costMicroUsd: written.costMicroUsd,
      dedupeKey: `story/1:${spec.key}`,
    });
    if (!res.ok) continue;
    opts.spoken.add(a.outlet.id);
    out.push({ slug: res.slug, outlet: a.outlet.name, role: a.role });
  }
  return out;
}

/** Active lore about these clubs (and their players), as lines a writer may draw on. */
export async function loreLines(db: Db, teamIds: string[]): Promise<string[]> {
  if (!teamIds.length) return [];
  const rows = await db<
    { kind: string; title: string; run: Run | null; outlet: string | null; team: string; subject: string | null }[]
  >`
    select l.kind, l.title, l.run, o.name as outlet, t.name as team, p.name as subject
    from lore l join teams t on t.id = l.team_id left join outlets o on o.id = l.outlet_id
    left join players p on p.id = l.subject_id and l.subject_kind = 'player'
    where l.team_id in ${db(teamIds)} and l.status = 'active' order by l.created_at limit 6`;
  // No numbers: a writer may only state numbers from its facts.
  return rows.map((r) =>
    r.kind === "cult-hero"
      ? `${r.subject} is a cult hero to ${r.team} fans, who call them ${r.title} (a nickname from ${r.outlet ?? "the fans"}, for scoring winning goals)`
      : `${r.team} are ${r.title} to ${r.outlet ?? "the satirists"}, a running joke about their run of ${r.run === "draws" ? "draws" : "matches without a goal"}`,
  );
}

/** A club's lore for its page. */
export async function teamLore(db: Db, teamId: string) {
  const rows = await db<
    {
      kind: "cult-hero" | "running-joke";
      title: string;
      basis: string;
      status: "active" | "ended";
      outlet: string | null;
      outlet_slug: string | null;
      subject: string | null;
      season: string;
      started_round: number;
      ended_round: number | null;
    }[]
  >`
    select l.kind, l.title, l.basis, l.status, o.name as outlet, o.slug as outlet_slug, p.name as subject,
      s.name as season, l.started_round, l.ended_round
    from lore l join seasons s on s.id = l.season_id left join outlets o on o.id = l.outlet_id
    left join players p on p.id = l.subject_id and l.subject_kind = 'player'
    where l.team_id = ${teamId} order by (l.status = 'active') desc, l.updated_at desc limit 8`;
  return rows.map((r) => ({
    kind: r.kind,
    title: r.title,
    basis: r.basis,
    status: r.status,
    subject: r.subject,
    outlet: r.outlet && r.outlet_slug ? { name: r.outlet, slug: r.outlet_slug } : null,
    since: { season: r.season, round: r.started_round },
    endedRound: r.ended_round,
  }));
}
