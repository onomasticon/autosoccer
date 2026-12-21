/**
 * After the Whistle (show/1, #205): the hosted round discussion. The anchor is the league podcast's
 * host, the analyst the league tactics outlet's host, and the guest a club voice with a stake in the
 * round who has appeared least. Segments: Keep the Receipts (predictions settled since the last
 * episode), match of the round (its replays), around the grounds, off the pitch (what the voices
 * posted), the interview (the manager's own recorded post-match review, never written by the host)
 * and next up (the analyst's call, published as a post with a recorded prediction so it settles
 * from the official result).
 */
import type { EditorialFacts, ShowSpeaker } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { stream } from "../cast/persona.ts";
import { outletsFor } from "../social/outlets.ts";
import { publishPost } from "../social/publish.ts";
import { voiceFor } from "../social/speech.ts";
import type { FixtureFacts, RoundFacts } from "./facts.ts";
import type { Planner } from "./produce.ts";
import { matchBlocks, ordinal, plural, theLeague } from "./rewind.ts";
import type { Block, Line, Source } from "./rundown.ts";

export const ATW = "after-the-whistle";
const ANCHOR = "atw-anchor";
const ANALYST = "atw-analyst";
const GUEST = "atw-guest";
const MANAGER = "atw-manager";
const COMMENTATOR = "atw-commentator";

interface Person {
  outletId: string;
  outlet: string;
  personId: string | null;
  name: string;
  slug: string | null;
  teamId: string | null;
}

async function voiceOfOutlet(db: Db, o: { id: string; name: string; host: string | null; team_id: string | null }) {
  const [p] = o.host
    ? await db<{ name: string; slug: string }[]>`select name, slug from people where id = ${o.host}`
    : [];
  return {
    outletId: o.id,
    outlet: o.name,
    personId: o.host,
    name: p?.name ?? o.name,
    slug: p?.slug ?? null,
    teamId: o.team_id,
  } satisfies Person;
}

/** How decisive a fixture was: goals, a change at the top, and the sides' standing. */
function weight(x: FixtureFacts, f: RoundFacts) {
  if (x.outcome || !x.score) return -1;
  const goals = x.score.home + x.score.away;
  const pos = (t: string) => f.tableAfter.find((s) => s.team === t)?.position ?? 99;
  const top = Math.min(pos(x.home.id), pos(x.away.id));
  const decided = x.score.home !== x.score.away ? 1 : 0;
  return goals * 3 + decided * 2 + (top <= 2 ? 3 : 0) + (x.moments?.length ? 1 : 0);
}

export const afterTheWhistle: Planner = async (db, f, edition) => {
  const r = stream(`show/1:${ATW}:${f.season.id}:${f.round}`);
  const v = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const outlets = await outletsFor(db, f.season.id);
  const podcast = outlets.find((o) => o.kind === "podcast");
  const tactics = outlets.find((o) => o.kind === "tactics");
  if (!podcast || !tactics) throw new Error("After the Whistle needs the league podcast and tactics outlets");
  const anchor = await voiceOfOutlet(db, podcast);
  const analyst = await voiceOfOutlet(db, tactics);

  const played = f.fixtures.filter((x) => !x.outcome && x.score);
  const motr = [...played].sort((a, b) => weight(b, f) - weight(a, f))[0] ?? null;

  // The guest: a club voice (fan channel or supporter group) of a side in the match of the round,
  // else of any side this round, preferring whoever has appeared least on the programme.
  const stake = new Set(motr ? [motr.home.id, motr.away.id] : played.flatMap((x) => [x.home.id, x.away.id]));
  const pool = outlets.filter((o) => (o.kind === "fan-channel" || o.kind === "supporter-group") && o.team_id);
  const appearances = new Map<string, number>();
  for (const row of await db<{ outlet: string | null }[]>`
    select s->>'outletId' as outlet from show_editions e, jsonb_array_elements(coalesce(e.rundown->'speakers', '[]')) s
    where e.league_id = ${f.league.id} and e.programme = ${ATW} and e.status = 'published' and s->>'role' = 'guest'`)
    if (row.outlet) appearances.set(row.outlet, (appearances.get(row.outlet) ?? 0) + 1);
  const ranked = pool
    .map((o) => ({ o, stake: stake.has(o.team_id!) ? 0 : 1, seen: appearances.get(o.id) ?? 0, tie: r() }))
    .sort((a, b) => a.stake - b.stake || a.seen - b.seen || a.tie - b.tie);
  const guest = ranked[0] ? await voiceOfOutlet(db, ranked[0].o) : null;
  const teamName = (id: string | null) => (id ? (f.teams.get(id)?.name ?? null) : null);

  const speakers: Array<ShowSpeaker & { outletId?: string }> = [
    {
      id: ANCHOR,
      name: anchor.name,
      role: "anchor",
      affiliation: anchor.outlet,
      personSlug: anchor.slug,
      outletId: anchor.outletId,
    },
    {
      id: ANALYST,
      name: analyst.name,
      role: "analyst",
      affiliation: analyst.outlet,
      personSlug: analyst.slug,
      outletId: analyst.outletId,
    },
    {
      id: COMMENTATOR,
      name: "Toby Lindqvist",
      role: "commentator",
      affiliation: "Rewind commentary",
      personSlug: null,
    },
  ];
  if (guest)
    speakers.push({
      id: GUEST,
      name: guest.name,
      role: "guest",
      affiliation: `${guest.outlet}${teamName(guest.teamId) ? ` (${teamName(guest.teamId)} supporters)` : ""}`,
      personSlug: guest.slug,
      outletId: guest.outletId,
    });

  const blocks: Block[] = [];
  const notes: string[] = [];
  let n = 0;
  const line = (speaker: string, text: string, o: Partial<Line> = {}): Line => ({
    id: `l${++n}`,
    speaker,
    text,
    label:
      speaker === ANALYST
        ? "analysis"
        : speaker === MANAGER
          ? "interview"
          : speaker === COMMENTATOR
            ? "commentary"
            : "opinion",
    sources: [],
    facts: [],
    priority: speaker === ANCHOR ? 1 : 2,
    ...o,
  });
  const chapter = (
    id: string,
    title: string,
    chapterKind: string,
    fixtureId: string | null = null,
    teams: string[] = [],
  ) => blocks.push({ kind: "chapter", id, title, chapterKind, fixtureId, teams });
  const slugOf = (id: string) => f.teams.get(id)?.slug ?? id;

  // Cold open.
  chapter("open", "Cold open", "intro");
  blocks.push({
    kind: "card",
    id: "title",
    card: {
      type: "title",
      title: "After the Whistle",
      subtitle: `${f.league.name} · ${f.season.name}, round ${f.round}`,
    },
    sources: [{ table: "seasons", id: f.season.id }],
    min: 4,
    lines: [
      line(
        ANCHOR,
        `${v(["Welcome to After the Whistle.", "This is After the Whistle.", "Good to have you with us on After the Whistle."])} I'm ${anchor.name}, with ${analyst.name}${guest ? ` and, joining us, ${guest.name} from ${guest.outlet}` : ""}. Round ${f.round} of ${f.season.name} in ${theLeague(f.league.name)} is done, and there's plenty to get through.`,
        { facts: [`${f.round}`, f.season.name], priority: 1 },
      ),
    ],
  });

  // Keep the Receipts: calls settled since the last episode.
  const [prev] = await db<{ cutoff: Date }[]>`
    select cutoff from show_editions where league_id = ${f.league.id} and programme = ${ATW} and status = 'published'
      and id <> ${edition.id} and cutoff < ${f.cutoff} order by cutoff desc limit 1`;
  const receipts = await db<
    {
      slug: string;
      claim: string;
      outcome: "right" | "wrong";
      outlet: string;
      fixture_id: string;
      home: string;
      away: string;
      hs: number;
      as: number;
    }[]
  >`
    select p.slug, p.prediction->>'claim' as claim, p.prediction->>'outcome' as outcome, o.name as outlet,
      f.id as fixture_id, h.name as home, a.name as away, m.home_score as hs, m.away_score as as
    from posts p join outlets o on o.id = p.outlet_id
      join fixtures f on f.id = (p.prediction->>'fixtureId')::uuid join matches m on m.fixture_id = f.id
      join teams h on h.id = f.home_team_id join teams a on a.id = f.away_team_id
    where p.withdrawn_at is null and p.prediction->>'outcome' is not null and f.season_id = ${f.season.id}
      and (p.prediction->>'resolvedAt')::timestamptz <= ${f.cutoff}
      and (${prev?.cutoff ?? null}::timestamptz is null or (p.prediction->>'resolvedAt')::timestamptz > ${prev?.cutoff ?? null})
      and f.round <= ${f.round}
    order by (o.id = ${analyst.outletId}) desc, p.published_at desc limit 3`;
  if (receipts.length) {
    chapter("receipts", "Keep the Receipts", "receipts");
    receipts.forEach((x, i) => {
      const result = `${x.home} ${x.hs}–${x.as} ${x.away}`;
      const mine = x.outlet === analyst.outlet;
      blocks.push({
        kind: "card",
        id: `receipt-${i + 1}`,
        card: { type: "receipt", speaker: x.outlet, claim: x.claim, outcome: x.outcome, result, postSlug: x.slug },
        sources: [
          { table: "posts", id: x.slug },
          { table: "fixtures", id: x.fixture_id },
        ],
        min: 5,
        lines: [
          line(
            ANCHOR,
            `${i === 0 ? "First, Keep the Receipts. " : ""}${x.outlet} said: ${x.claim}. It finished ${x.home} ${x.hs}, ${x.away} ${x.as}. ${x.outcome === "right" ? "That one landed." : "That one didn't."}`,
            { facts: [`${x.hs}`, `${x.as}`, x.claim], priority: 2 },
          ),
          ...(mine
            ? [
                line(
                  ANALYST,
                  x.outcome === "right"
                    ? v(["I'll take that one. The record backed it up.", "Happy to have that on the board."])
                    : v([
                        "That's on me. The result says otherwise, and I'll own it.",
                        "Wrong, and it's on the record. Fair enough.",
                      ]),
                  { priority: 3 },
                ),
              ]
            : []),
        ],
      });
    });
  }

  // Match of the round.
  if (motr) {
    chapter("motr", `Match of the round: ${motr.home.name} v ${motr.away.name}`, "match", motr.fixtureId, [
      slugOf(motr.home.id),
      slugOf(motr.away.id),
    ]);
    const s = motr.score!;
    const src: Source[] = motr.matchId ? [{ table: "matches", id: motr.matchId }] : [];
    blocks.push({
      kind: "card",
      id: "motr-intro",
      card: {
        type: "fixture",
        home: motr.home,
        away: motr.away,
        lines:
          motr.before.home?.played && motr.before.away?.played
            ? [
                `Before kick-off: ${motr.home.name} ${ordinal(motr.before.home.position)}, ${motr.away.name} ${ordinal(motr.before.away.position)}`,
              ]
            : [`Round ${f.round} of ${f.season.name}`],
      },
      sources: [{ table: "fixtures", id: motr.fixtureId }],
      min: 4,
      lines: [
        line(ANCHOR, `Our match of the round: ${motr.home.name} against ${motr.away.name}. Let's have a look.`, {
          preResult: true,
          priority: 1,
        }),
      ],
    });
    blocks.push(...matchBlocks(motr, 0, COMMENTATOR, line, v, notes, ANCHOR));
    const winner = s.home > s.away ? motr.home : s.away > s.home ? motr.away : null;
    const scorers = motr.goals.filter((g) => !g.ownGoal && g.scorer).map((g) => g.scorer!);
    const lead = [...new Set(scorers)][0];
    blocks.push({
      kind: "card",
      id: "motr-result",
      card: {
        type: "result",
        matchId: motr.matchId ?? "",
        home: motr.home,
        away: motr.away,
        score: s,
        scorers: motr.goals.map((g) => ({ side: g.side, name: g.scorer ?? "Unknown", ownGoal: g.ownGoal })),
      },
      sources: src,
      min: 5,
      lines: [
        line(
          ANCHOR,
          `It finished ${motr.home.name} ${s.home}, ${motr.away.name} ${s.away}. ${analyst.name}, what did you see?`,
          {
            facts: [`${s.home}`, `${s.away}`],
            sources: src,
            priority: 1,
          },
        ),
        line(
          ANALYST,
          winner
            ? `${winner.name} found the decisive moments${lead ? `, and ${lead} was the one who took them` : ""}. ${s.home + s.away >= 3 ? "Open game, both boxes busy." : "Tight margins, settled by the finishing."}`
            : s.home + s.away === 0
              ? "Neither side found a way through. When the chances are this scarce, the shape holds and nothing breaks."
              : `Level at ${s.home}–${s.away}. Each side had its moment, and neither could build on it.`,
          { facts: [`${s.home}–${s.away}`, ...(lead ? [lead] : [])], sources: src, priority: 2 },
        ),
        ...(guest && (guest.teamId === motr.home.id || guest.teamId === motr.away.id)
          ? [
              line(
                GUEST,
                (() => {
                  const ours = guest.teamId === motr.home.id ? "home" : "away";
                  const us = s[ours];
                  const them = s[ours === "home" ? "away" : "home"];
                  return us > them
                    ? v([
                        "From where we sit, that's exactly the performance we wanted.",
                        "Our end will be happy with that one.",
                      ])
                    : us < them
                      ? v([
                          "Hard to watch from our end. We expect a response.",
                          "Not good enough, and the fans know it.",
                        ])
                      : v(["A point. We'll take it, but we wanted more.", "Honours even. Not the result we came for."]);
                })(),
                { label: "opinion", priority: 3 },
              ),
            ]
          : []),
      ],
    });
  }

  // Around the grounds.
  const others = f.fixtures.filter((x) => x !== motr);
  if (others.length) {
    chapter("grounds", "Around the grounds", "results");
    blocks.push({
      kind: "card",
      id: "results",
      card: { type: "results", rows: played.map((x) => ({ home: x.home, away: x.away, score: x.score! })) },
      sources: played.filter((x) => x.matchId).map((x) => ({ table: "matches", id: x.matchId! })),
      min: 5,
      lines: others.map((x) =>
        x.outcome
          ? line(
              ANCHOR,
              `${x.home.name} against ${x.away.name} wasn't played: ${x.outcome === "walkover" ? "it was awarded as a walkover" : "it was declared void"}.`,
              { priority: 2 },
            )
          : line(
              ANCHOR,
              x.score!.home === x.score!.away
                ? `${x.home.name} and ${x.away.name} shared it, ${x.score!.home} each.`
                : `${x.score!.home > x.score!.away ? x.home.name : x.away.name} beat ${x.score!.home > x.score!.away ? x.away.name : x.home.name}, ${Math.max(x.score!.home, x.score!.away)}–${Math.min(x.score!.home, x.score!.away)}.`,
              {
                facts: [
                  `${x.score!.home}`,
                  `${x.score!.away}`,
                  `${Math.max(x.score!.home, x.score!.away)}–${Math.min(x.score!.home, x.score!.away)}`,
                ],
                priority: 2,
              },
            ),
      ),
    });
  }
  const leader = f.tableAfter[0];
  if (leader) {
    const t = f.teams.get(leader.team)!;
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
          move: f.tableBefore.some((b) => b.played > 0)
            ? (f.tableBefore.find((b) => b.team === s.team)?.position ?? s.position) - s.position
            : 0,
        })),
      },
      sources: [{ table: "seasons", id: f.season.id }],
      min: 5,
      lines: [
        line(ANCHOR, `At the top, ${t.name} on ${plural(leader.points, "point")}.`, {
          facts: [`${leader.points}`],
          priority: 2,
        }),
      ],
    });
  }

  // Off the pitch: what the league's voices posted about the round (their words, labelled).
  const posts = await db<{ slug: string; title: string; outlet: string; label: string }[]>`
    select p.slug, p.title, o.name as outlet, p.label from posts p join outlets o on o.id = p.outlet_id
    where p.withdrawn_at is null and o.league_id = ${f.league.id} and p.prediction is null and p.format <> 'satire'
      and p.published_at <= ${f.cutoff} and p.published_at > ${prev?.cutoff ?? new Date(f.cutoff.getTime() - 36 * 3600_000)}
      and o.id not in (${anchor.outletId}, ${analyst.outletId}) and p.format not in ('watchalong', 'podcast-excerpt')
    -- Developing stories first, then club news; one post per outlet.
    order by (p.story_id is not null) desc, p.published_at desc limit 12`;
  const seenOutlets = new Set<string>();
  const talk = posts.filter((p) => !seenOutlets.has(p.outlet) && seenOutlets.add(p.outlet)).slice(0, 2);
  if (talk.length) {
    chapter("off-pitch", "Off the pitch", "talk");
    for (const [i, p] of talk.entries())
      blocks.push({
        kind: "card",
        id: `talk-${i + 1}`,
        card: {
          type: "quote",
          speaker: p.outlet,
          text: p.title,
          label: p.label === "analysis" ? "analysis" : "opinion",
          postSlug: p.slug,
        },
        sources: [{ table: "posts", id: p.slug }],
        min: 4,
        lines: [
          line(ANCHOR, `${i === 0 ? "Away from the pitch, " : "And "}${p.outlet} posted this: ${p.title}.`, {
            facts: [p.title],
            priority: 3,
          }),
        ],
      });
  }

  // The interview: a manager's own recorded post-match review.
  if (motr) {
    const reviews = await db<
      { name: string; model: string; team_id: string; lesson: string | null; summary: string | null }[]
    >`
      select ma.name, ma.model, ma.team_id, r.output->>'lesson' as lesson, r.output->>'summary' as summary
      from agent_runs r join manager_agents ma on ma.id = r.agent_id
      where r.agent_kind = 'manager' and r.purpose = 'post_match' and r.status = 'succeeded' and r.fixture_id = ${motr.fixtureId}
        and r.finished_at <= ${f.cutoff}`;
    const s = motr.score!;
    const rank = (t: string) => (t === motr.home.id ? s.home - s.away : s.away - s.home);
    const pick = reviews.filter((x) => x.lesson || x.summary).sort((a, b) => rank(b.team_id) - rank(a.team_id))[0];
    chapter("interview", "The interview", "interview", motr.fixtureId, [slugOf(motr.home.id), slugOf(motr.away.id)]);
    if (pick) {
      const club = teamName(pick.team_id)!;
      speakers.push({
        id: MANAGER,
        name: pick.name,
        role: "interviewee",
        affiliation: `Manager, ${club} (AI model ${pick.model})`,
        personSlug: null,
      });
      const answer = [pick.summary, pick.lesson].filter(Boolean).join(" ");
      blocks.push({
        kind: "card",
        id: "interview",
        card: {
          type: "quote",
          speaker: `${pick.name}, manager of ${club}`,
          text: answer,
          label: "interview",
          postSlug: null,
        },
        sources: [{ table: "fixtures", id: motr.fixtureId }],
        min: 5,
        lines: [
          line(
            ANCHOR,
            `We asked ${pick.name}, ${possessive(club)} manager, about the match. This is the review the manager recorded after the final whistle.`,
            {
              priority: 2,
            },
          ),
          line(MANAGER, answer, { label: "interview", facts: [answer], priority: 3 }),
        ],
      });
    } else {
      blocks.push({
        kind: "card",
        id: "panel",
        card: {
          type: "missing",
          message: "No post-match review is on record from either manager, so the panel takes it.",
        },
        sources: [{ table: "fixtures", id: motr.fixtureId }],
        min: 4,
        lines: [
          line(ANCHOR, "Neither manager has a post-match review on record, so it's over to the panel.", {
            priority: 2,
          }),
          line(
            ANALYST,
            "Then I'll say it: the result reflects the chances each side made. The record will show whether it holds up.",
            {
              priority: 3,
            },
          ),
        ],
      });
    }
  }

  // Next up: the analyst's call, as a post with a recorded prediction.
  chapter("next", "Next up", "next");
  const rows = f.next.rows;
  if (rows.length && !f.nextStarted && !f.finale) {
    const pos = (t: string) => f.tableAfter.find((s) => s.team === t)?.position ?? 99;
    const pts = (t: string) => f.tableAfter.find((s) => s.team === t)?.points ?? 0;
    const big = [...rows].sort(
      (a, b) => Math.min(pos(a.home.id), pos(a.away.id)) - Math.min(pos(b.home.id), pos(b.away.id)),
    )[0]!;
    const fav = pos(big.home.id) <= pos(big.away.id) ? big.home : big.away;
    const dog = fav === big.home ? big.away : big.home;
    const claim = `${fav.name} to beat ${dog.name} in round ${f.next.round}`;
    const fact = {
      id: `show:next:${big.fixtureId}`,
      kind: "stat" as const,
      statement: `${fav.name} are ${ordinal(pos(fav.id))} on ${plural(pts(fav.id), "point")}; ${dog.name} are ${ordinal(pos(dog.id))} on ${plural(pts(dog.id), "point")}`,
      value: { favourite: fav.id, positions: [pos(fav.id), pos(dog.id)] },
      source: { table: "fixtures", id: big.fixtureId },
    };
    const knowledge: EditorialFacts = {
      contract: "editorial-facts/1",
      seasonId: f.season.id,
      matchId: null,
      generatedFrom: { resultFinalHash: null, standingsAfterRound: f.round },
      match: null,
      facts: [fact],
    };
    const res = await publishPost(db, {
      outletId: analyst.outletId,
      authorPersonId: analyst.personId,
      format: "analysis",
      label: "prediction",
      draft: {
        title: `My call for the next round: ${fav.name} to beat ${dog.name}`,
        body: `On After the Whistle I made my call: I expect ${fav.name} to beat ${dog.name}. ${fact.statement}. The table points one way, and I'm going with it. The result will settle it.`,
        citations: [{ factId: fact.id, text: fact.statement }],
      },
      knowledge,
      upcoming: [`${fav.name} v ${dog.name}`],
      fixtureIds: [big.fixtureId],
      knowledgeAsOf: f.cutoff,
      prediction: { claim, fixtureId: big.fixtureId, test: { kind: "team-wins", teamId: fav.id, expected: true } },
      writer: { kind: "offline", model: null },
      dedupeKey: `show/1:${ATW}:prediction:${f.season.id}:${f.round}`,
    });
    if (!res.ok) notes.push(`The analyst's call wasn't published: ${res.errors.join("; ")}.`);
    blocks.push({
      kind: "card",
      id: "prediction",
      card: {
        type: "prediction",
        speaker: analyst.name,
        claim,
        home: big.home,
        away: big.away,
        postSlug: res.ok ? res.slug : null,
      },
      sources: [{ table: "fixtures", id: big.fixtureId }],
      min: 5,
      lines: [
        line(ANCHOR, `Round ${f.next.round} next. ${analyst.name}, your call?`, {
          facts: [`${f.next.round}`],
          priority: 2,
        }),
        line(ANALYST, `${fav.name} to beat ${dog.name}. I'll stand by it, and we'll check the receipt next time.`, {
          label: "prediction",
          priority: 2,
        }),
      ],
    });
  } else {
    blocks.push({
      kind: "card",
      id: "next",
      card: {
        type: "fixtures",
        round: f.next.round,
        rows: rows.map((x) => ({ home: x.home, away: x.away, scheduledAt: x.scheduledAt.toISOString() })),
        note: rows.length
          ? null
          : f.finale
            ? "The next season's fixtures haven't been confirmed yet."
            : "No fixtures are confirmed yet.",
      },
      sources: rows.map((x) => ({ table: "fixtures", id: x.fixtureId })),
      min: 4,
      lines: [
        line(
          ANCHOR,
          f.finale
            ? "That's the season done. We'll be back when the next one starts."
            : rows.length
              ? "Here's what's next. No calls this time: it's already under way."
              : "The next fixtures aren't confirmed yet.",
          { priority: 2 },
        ),
      ],
    });
  }

  // Close.
  blocks.push({
    kind: "card",
    id: "credits",
    card: {
      type: "credits",
      lines: [
        `Presented by ${anchor.name} (${anchor.outlet}) with ${analyst.name} (${analyst.outlet})${guest ? ` and ${guest.name} (${guest.outlet})` : ""}.`,
        "AI characters. Every result, score and table is from the official record; replays are the league's own.",
        "Interview answers are the managers' recorded post-match reviews, not written for the show.",
      ],
    },
    sources: [{ table: "seasons", id: f.season.id }],
    min: 4,
    lines: [
      line(
        ANCHOR,
        v(["That's After the Whistle. See you after the next round.", "That's all from us. Until next round."]),
        { priority: 1 },
      ),
    ],
  });

  const personaVoice = (p: Person | null) => voiceFor(p?.personId ?? p?.outletId ?? "atw");
  return {
    title: `After the Whistle · ${f.season.name}, round ${f.round}`,
    blocks,
    speakers,
    notes,
    brief:
      "After the Whistle is a lively studio discussion of the round. The anchor leads and keeps it moving; the analyst explains with the record; the guest speaks for their club's fans. Natural conversational lines, specific, no hype words, no invented facts.",
    voiceOf: (s) => ({
      voice:
        s === ANCHOR
          ? personaVoice(anchor)
          : s === ANALYST
            ? personaVoice(analyst)
            : s === GUEST
              ? personaVoice(guest)
              : s === MANAGER
                ? voiceFor(`manager:${f.season.id}:${f.round}`)
                : "ash",
      instructions:
        s === ANCHOR
          ? "A warm, quick studio anchor leading a football discussion show."
          : s === ANALYST
            ? "A thoughtful tactics analyst on a studio panel: precise and calm."
            : s === GUEST
              ? "A passionate supporter speaking for their club's fans on a studio panel."
              : s === MANAGER
                ? "A football manager giving a measured post-match review."
                : "A live match commentator: energetic on goals, quick, but always clear.",
    }),
    // Presenters only: the manager's answer, quotes and receipts' claims are never rewritten.
    polishable: (l) =>
      (l.speaker === ANCHOR || l.speaker === ANALYST || l.speaker === GUEST) && l.label !== "prediction",
  };
};

const possessive = (name: string) => (name.endsWith("s") ? `${name}'` : `${name}'s`);
