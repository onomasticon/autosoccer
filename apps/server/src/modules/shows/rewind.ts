/**
 * Rewind (show/1, #205): the narrated round highlights show. One calm narrator travels from ground
 * to ground in kickoff order; distinct match commentators take over for the action. Every fixture
 * gets a chapter: pre-match context (from before the round), its verified moments as replay clips
 * with commentary, a slow-motion look at the decisive goal, then the result. It closes with all
 * results, the table, the confirmed fixtures that follow and credits.
 *
 * Spoiler-safe by construction: titles and pre-match lines never carry the result, the score bug
 * follows the replay tick, and the table only comes after the last match. Templates write every line
 * (deterministically, varied by a hash of the round); the model writer may improve the narrator's
 * lines under the same checks (script.ts).
 */
import type { ShowSpeaker } from "@autosoccer/contracts";
import { stream } from "../cast/persona.ts";
import type { FixtureFacts, RoundFacts } from "./facts.ts";
import type { Block, Line, Source } from "./rundown.ts";

/** The show's own cast: fictional, the same voices every episode. */
export const REWIND_CAST: ShowSpeaker[] = [
  { id: "rewind-narrator", name: "Morgan Vale", role: "narrator", affiliation: "Rewind", personSlug: null },
  {
    id: "rewind-commentator-a",
    name: "Jess Akande",
    role: "commentator",
    affiliation: "Rewind commentary",
    personSlug: null,
  },
  {
    id: "rewind-commentator-b",
    name: "Toby Lindqvist",
    role: "commentator",
    affiliation: "Rewind commentary",
    personSlug: null,
  },
];
export const REWIND_VOICES: Record<string, string> = {
  "rewind-narrator": "cedar",
  "rewind-commentator-a": "coral",
  "rewind-commentator-b": "ash",
};

/** Seconds of a slow-motion look before the decisive goal, and its rate. */
export const SLOWMO = { before: 3, after: 0.5, rate: 0.5 } as const;

export const ordinal = (n: number) =>
  `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : /(ch|sh|s|x)$/.test(w) ? "es" : "s"}`;
/** "the Founders League", not "the The Original League". */
export const theLeague = (name: string) => (/^the /i.test(name) ? name : `the ${name}`);

function formWords(f: string): string | null {
  if (!f) return null;
  const w = [...f].filter((x) => x === "W").length;
  const d = [...f].filter((x) => x === "D").length;
  const l = [...f].filter((x) => x === "L").length;
  const parts = [w && plural(w, "win"), d && plural(d, "draw"), l && plural(l, "defeat")].filter(Boolean);
  return `${parts.join(", ")} from their last ${f.length}`;
}

export function rewindTitle(f: Pick<RoundFacts, "round" | "season">) {
  return `Rewind · ${f.season.name}, round ${f.round}`;
}

export function buildRewind(f: RoundFacts): { blocks: Block[]; speakers: ShowSpeaker[]; notes: string[] } {
  const r = stream(`show/1:rewind:${f.season.id}:${f.round}`);
  const v = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const N = "rewind-narrator";
  const blocks: Block[] = [];
  const notes: string[] = [];
  let n = 0;
  const line = (speaker: string, text: string, o: Partial<Line> = {}): Line => ({
    id: `l${++n}`,
    speaker,
    text,
    label: speaker === N ? "narration" : "commentary",
    sources: [],
    facts: [],
    priority: speaker === N ? 1 : 2,
    ...o,
  });

  // Opening: titles and a spoiler-free introduction.
  const count = f.fixtures.length;
  blocks.push({ kind: "chapter", id: "opening", title: "Opening", chapterKind: "opening", fixtureId: null, teams: [] });
  blocks.push({
    kind: "card",
    id: "titles",
    card: { type: "title", title: "Rewind", subtitle: `${f.league.name} · ${f.season.name}, round ${f.round}` },
    sources: [],
    min: 4,
    lines: [
      line(
        N,
        `${v(["Welcome to Rewind.", "This is Rewind.", "Hello, and welcome to Rewind."])} Round ${f.round} of ${f.season.name} in ${theLeague(f.league.name)}: ${plural(count, "match")}, ${v(["in the order they kicked off", "one ground at a time", "from first kick-off to last"])}.`,
        { facts: [`round ${f.round}`, `${count} matches`], priority: 0, preResult: true },
      ),
    ],
  });

  f.fixtures.forEach((x, i) => {
    const c = i % 2 === 0 ? "rewind-commentator-a" : "rewind-commentator-b";
    blocks.push({
      kind: "chapter",
      id: `match-${i + 1}`,
      title: `${x.home.name} v ${x.away.name}`,
      chapterKind: "match",
      fixtureId: x.fixtureId,
      teams: [x.home.slug, x.away.slug],
    });
    const ctx = context(x, f);
    blocks.push({
      kind: "card",
      id: `fixture-${i + 1}`,
      card: { type: "fixture", home: x.home, away: x.away, lines: ctx.lines },
      sources: [{ table: "fixtures", id: x.fixtureId }],
      min: 3,
      lines: [
        line(N, ctx.say(v, i === 0), {
          facts: ctx.facts,
          preResult: true,
          sources: [{ table: "fixtures", id: x.fixtureId }],
          priority: 1,
        }),
      ],
    });
    blocks.push(...matchBlocks(x, i, c, line, v, notes));
    // The result, only after the highlights.
    const score = x.score;
    const scorers = x.goals.map((g) => ({ side: g.side, name: g.scorer ?? "Unknown scorer", ownGoal: g.ownGoal }));
    if (score && x.matchId) {
      const res =
        score.home === score.away
          ? `${x.home.name} ${score.home}, ${x.away.name} ${score.away}: honours even.`
          : `${score.home > score.away ? x.home.name : x.away.name} ${v(["take it", "win it", "get the points"])}: ${x.home.name} ${score.home}, ${x.away.name} ${score.away}.`;
      blocks.push({
        kind: "card",
        id: `result-${i + 1}`,
        card: { type: "result", home: x.home, away: x.away, score, scorers, matchId: x.matchId },
        sources: [{ table: "matches", id: x.matchId }],
        min: 3.5,
        lines: [
          line(N, `Full time. ${res}`, {
            facts: [`${score.home}–${score.away}`, `${score.home} ${score.away}`],
            sources: [{ table: "matches", id: x.matchId }],
            priority: 1,
          }),
        ],
      });
    }
  });

  // All results, the table, what's next, credits.
  blocks.push({
    kind: "chapter",
    id: "results",
    title: "All the results",
    chapterKind: "results",
    fixtureId: null,
    teams: [],
  });
  const played = f.fixtures.filter((x) => x.score);
  blocks.push({
    kind: "card",
    id: "results",
    card: { type: "results", rows: played.map((x) => ({ home: x.home, away: x.away, score: x.score! })) },
    sources: played.filter((x) => x.matchId).map((x) => ({ table: "matches", id: x.matchId! })),
    min: 6,
    lines: [
      line(
        N,
        v(["That's every ground visited. Here's how the round finished.", "So, all the results from the round."]),
        { priority: 1 },
      ),
    ],
  });
  const before = new Map(f.tableBefore.map((s) => [s.team, s.position]));
  const leader = f.tableAfter[0];
  const leaderTeam = leader ? f.teams.get(leader.team) : null;
  blocks.push({ kind: "chapter", id: "table", title: "The table", chapterKind: "table", fixtureId: null, teams: [] });
  blocks.push({
    kind: "card",
    id: "table",
    card: {
      type: "table",
      rows: f.tableAfter.map((s) => ({
        position: s.position,
        team: f.teams.get(s.team)!,
        played: s.played,
        goalDifference: s.goalDifference,
        points: s.points,
        // No movement before anyone had played: the opening table is only alphabetical.
        move: f.tableBefore.some((b) => b.played > 0) ? (before.get(s.team) ?? s.position) - s.position : 0,
      })),
    },
    sources: [{ table: "seasons", id: f.season.id }],
    min: 7,
    lines:
      leader && leaderTeam
        ? [
            line(
              N,
              f.finale
                ? `And that's ${f.season.name} done. ${leaderTeam.name} finish top, on ${plural(leader.points, "point")}.`
                : `${leaderTeam.name} ${(before.get(leader.team) ?? 1) === 1 ? "stay" : "go"} top, on ${plural(leader.points, "point")} after ${plural(leader.played, "match")}.`,
              {
                facts: [`${leader.points} points`, `${leader.played} matches`],
                sources: [{ table: "seasons", id: f.season.id }],
                priority: 1,
              },
            ),
          ]
        : [],
  });
  blocks.push({
    kind: "chapter",
    id: "next",
    title: f.finale ? "What's next" : "Next up",
    chapterKind: "next",
    fixtureId: null,
    teams: [],
  });
  const nextRows = f.next.rows;
  blocks.push({
    kind: "card",
    id: "next",
    card: {
      type: "fixtures",
      round: f.next.round,
      rows: nextRows.map((x) => ({ home: x.home, away: x.away, scheduledAt: x.scheduledAt.toISOString() })),
      note: nextRows.length
        ? null
        : f.finale
          ? "The next season's fixtures haven't been confirmed yet."
          : "No fixtures are confirmed yet.",
    },
    sources: nextRows.map((x) => ({ table: "fixtures", id: x.fixtureId })),
    min: 5,
    lines: [
      line(
        N,
        nextRows.length
          ? f.finale
            ? `${f.next.seasonName} is on the calendar: the opening round is confirmed, and here it is.`
            : `Round ${f.next.round} is next. Here's who plays whom.`
          : f.finale
            ? "Next season's fixtures aren't confirmed yet, so that's where we'll leave it."
            : "The next fixtures aren't confirmed yet.",
        { facts: f.next.round ? [`round ${f.next.round}`] : [], priority: 1 },
      ),
    ],
  });
  blocks.push({ kind: "chapter", id: "credits", title: "Credits", chapterKind: "credits", fixtureId: null, teams: [] });
  blocks.push({
    kind: "card",
    id: "credits",
    card: {
      type: "credits",
      lines: [
        "Narrated by Morgan Vale · commentary by Jess Akande and Toby Lindqvist (fictional AI voices)",
        "Footage: the league's official replays, shown as recorded",
        `Facts: official results and tables as of the end of round ${f.round}`,
      ],
    },
    sources: [],
    min: 5,
    lines: [
      line(N, v(["That's Rewind. See you after the next round.", "That's all from Rewind. Until next round."]), {
        priority: 3,
      }),
    ],
  });
  return { blocks, speakers: REWIND_CAST, notes };
}

function context(x: FixtureFacts, f: RoundFacts) {
  const lines: string[] = [];
  const facts: string[] = [];
  const hp = x.before.home?.played ? x.before.home.position : null;
  const ap = x.before.away?.played ? x.before.away.position : null;
  if (hp && ap) {
    lines.push(`Before kick-off: ${x.home.name} ${ordinal(hp)}, ${x.away.name} ${ordinal(ap)}`);
    facts.push(`${ordinal(hp)}`, `${ordinal(ap)}`, String(hp), String(ap));
  } else lines.push(`Round ${f.round} of ${f.season.name}`);
  const hf = formWords(x.form.home);
  const af = formWords(x.form.away);
  if (hf) lines.push(`${x.home.name}: ${hf}`);
  if (af) lines.push(`${x.away.name}: ${af}`);
  for (const s of [x.form.home, x.form.away])
    if (s) facts.push(`${s.length}`, ...["W", "D", "L"].map((k) => String([...s].filter((y) => y === k).length)));
  if (x.lastMeeting) {
    const m = x.lastMeeting;
    lines.push(`Last meeting: ${m.home} ${m.score.home}–${m.score.away} ${m.away} (${m.season}, round ${m.round})`);
    facts.push(`${m.score.home}–${m.score.away}`, m.season, `round ${m.round}`);
  }
  const say = (v: <T>(xs: readonly T[]) => T, first: boolean) => {
    const open = first
      ? v([`We start with ${x.home.name} against ${x.away.name}.`, `First up: ${x.home.name} and ${x.away.name}.`])
      : v([
          `On to ${x.home.name} against ${x.away.name}.`,
          `Next, ${x.home.name} host ${x.away.name}.`,
          `Now ${x.home.name} and ${x.away.name}.`,
        ]);
    const pos = hp && ap ? ` ${x.home.name} started the round ${ordinal(hp)}, ${x.away.name} ${ordinal(ap)}.` : "";
    const when = x.lastMeeting?.season === f.season.name ? "earlier this season" : `in ${x.lastMeeting?.season}`;
    const last = x.lastMeeting
      ? ` When they met ${when}, it finished ${x.lastMeeting.home} ${x.lastMeeting.score.home}, ${x.lastMeeting.away} ${x.lastMeeting.score.away}.`
      : "";
    return `${open}${pos}${last}`;
  };
  return { lines, facts, say };
}

/** A fixture's highlights: clips with commentary (by `c`), a slow-motion replay, or an honest card. */
export function matchBlocks(
  x: FixtureFacts,
  i: number,
  c: string,
  line: (speaker: string, text: string, o?: Partial<Line>) => Line,
  v: <T>(xs: readonly T[]) => T,
  notes: string[],
  narrator = "rewind-narrator",
): Block[] {
  const N = narrator;
  const src: Source[] = x.matchId ? [{ table: "matches", id: x.matchId }] : [];
  if (x.outcome) {
    const text =
      x.outcome === "walkover"
        ? `No match was played: it was awarded to ${x.walkoverTo === "home" ? x.home.name : x.away.name} as a walkover.`
        : "No match was played, and the fixture was declared void.";
    return [
      {
        kind: "card",
        id: `missing-${i + 1}`,
        card: { type: "missing", message: text },
        sources: [{ table: "fixtures", id: x.fixtureId }],
        min: 4,
        lines: [line(N, text, { priority: 1 })],
      },
    ];
  }
  if (!x.moments || !x.matchId) {
    notes.push(...x.notes);
    const text = "There's no replay footage on record for this one, so we can't show you the action.";
    return [
      {
        kind: "card",
        id: `missing-${i + 1}`,
        card: { type: "missing", message: "No replay footage is on record for this match." },
        sources: [{ table: "fixtures", id: x.fixtureId }],
        min: 4,
        lines: [line(N, text, { priority: 2 })],
      },
    ];
  }
  notes.push(...x.notes);
  const blocks: Block[] = [];
  const replayUrl = `/matches/${x.matchId}/replay.json.gz`;
  const goals = x.goals.map((g) => ({ tick: g.tick, side: g.side, scorer: g.scorer }));
  // Merge overlapping moment windows into clips.
  const windows: Array<{ start: number; end: number; moments: typeof x.moments }> = [];
  for (const m of x.moments) {
    const last = windows.at(-1);
    if (last && m.start <= last.end) {
      last.end = Math.max(last.end, m.end);
      last.moments.push(m);
    } else windows.push({ start: m.start, end: m.end, moments: [m] });
  }
  if (!windows.length) {
    blocks.push({
      kind: "card",
      id: `quiet-${i + 1}`,
      card: { type: "missing", message: "No goals and no clear-cut saves made the highlights." },
      sources: src,
      min: 3,
      lines: [
        line(
          N,
          v([
            "Not much to show you from this one: no goals, and no saves of note.",
            "A quiet one, with nothing that made the highlights.",
          ]),
          { preResult: false, priority: 2 },
        ),
      ],
    });
  }
  windows.forEach((w, k) => {
    const commentary = w.moments.map((m) => {
      const offset = (m.tick - w.start) / x.tickRate - (m.kind === "goal" ? 0.4 : 1.2);
      if (m.kind === "goal" && m.goal) {
        const g = x.goals.find((y) => y.tick === m.tick);
        const who = g?.scorer ?? "they";
        const s = m.goal.score;
        const text = g?.ownGoal
          ? `Oh, it's gone in off a defender! An own goal. ${x.home.name} ${s.home}, ${x.away.name} ${s.away}.`
          : `${v(["Goal!", "It's in!", "And that's a goal!"])} ${who}! ${x.home.name} ${s.home}, ${x.away.name} ${s.away}.`;
        return { line: line(c, text, { facts: [`${s.home}`, `${s.away}`], sources: src, priority: 1 }), offset };
      }
      return {
        line: line(
          c,
          v(["Strong hands from the keeper.", "Good catch, and that's held.", "Well held by the goalkeeper."]),
          { sources: src, priority: 3 },
        ),
        offset,
      };
    });
    blocks.push({
      kind: "clip",
      id: `clip-${i + 1}-${k + 1}`,
      clip: {
        matchId: x.matchId!,
        replayUrl,
        fromTick: w.start,
        toTick: w.end,
        tickRate: x.tickRate,
        rate: 1,
        replay: false,
        home: x.home,
        away: x.away,
        goals,
        label: w.moments.some((m) => m.kind === "goal") ? "Goal" : "Keeper catch",
      },
      lines: commentary,
    });
  });
  // A slow-motion look at the decisive goal (the last goal of a won match, or a late equaliser).
  const decisive = x.goals.filter((g) => !g.ownGoal).at(-1);
  if (decisive && x.moments.some((m) => m.kind === "goal" && m.tick === decisive.tick)) {
    const from = Math.max(0, Math.round(decisive.tick - SLOWMO.before * x.tickRate));
    const to = Math.min(x.finalTick, Math.round(decisive.tick + SLOWMO.after * x.tickRate));
    blocks.push({
      kind: "clip",
      id: `replay-${i + 1}`,
      clip: {
        matchId: x.matchId,
        replayUrl,
        fromTick: from,
        toTick: to,
        tickRate: x.tickRate,
        rate: SLOWMO.rate,
        replay: true,
        home: x.home,
        away: x.away,
        goals,
        label: "Replay",
      },
      lines: [
        {
          line: line(c, v(["Let's see that again.", "One more look at that.", "Here it is again, slowed down."]), {
            sources: src,
            priority: 3,
          }),
          offset: 0.2,
        },
      ],
    });
  }
  return blocks;
}
