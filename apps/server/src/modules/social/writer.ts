/**
 * The offline writer (story/1): deterministic posts from templates, one per role in a story. Each
 * factual sentence restates an official fact it cites; everything else is the voice's opinion in its
 * own words. Nothing explains why a selection was made: no reason is on record, so none is given.
 *
 * Variants are picked from a hash of the dedupe key, so a retry writes the same words.
 */
import type { Fact, PostDraft } from "@autosoccer/contracts";
import { stream } from "../cast/persona.ts";

export type Role =
  | "critic" // the club's fan channel questions the selection
  | "defender" // the patient supporter group backs the replacement
  | "analyst" // the tactics creator reads it differently, from the recorded tactics
  | "critic-again" // the fan channel, when the player stays out
  | "revisit-right" // the fan channel, when the player is back (and maybe scores)
  | "revisit-wrong" // the fan channel walks back a prediction the record proved wrong
  | "round-thread" // the watchalong's routine round thread
  | "pundit" // a former player of the club, on the league's podcast
  // Club news (story/1 club-news.ts): what happened off the pitch since the last round.
  | "insider" // the transfer insider on a completed move
  | "signing" // the buying club's fan channel welcomes a signing
  | "finance-watch" // the finance creator on a loan or an administration
  | "worry" // the club's patient supporter group on its finances
  // Off-day creator stories (story/1 offday.ts), on days without a round.
  // Fan lore (story/1 lore.ts).
  | "cult-hero" // the club's fan channel adopts a cult hero, with a nickname
  | "running-joke" // the satire voice names (or returns to) a club's recorded run
  | "running-joke-ends" // the satire voice marks the end of the run
  | "prospect" // the tactics creator profiles a young player
  | "retrospective"; // the podcast looks back at a call the record proved wrong

export interface WriteSpec {
  role: Role;
  key: string;
  player: string;
  team: string;
  opponent: string;
  result: "W" | "D" | "L";
  goalsFor: number;
  goalsAgainst: number;
  goalsBefore: number;
  goalsInMatch?: number;
  replacements: string[];
  outletName: string;
  /** Fact ids by purpose (only those that exist are cited). */
  facts: {
    score?: Fact;
    lineup?: Fact;
    scorer?: Fact;
    tactics?: Fact;
    shots?: Fact;
    possession?: Fact;
    goal?: Fact;
    scores?: Fact[];
    /** A pundit's time at the club, from registrations. */
    career?: Fact;
    /** Club news and off-day stories: the event on record, and any supporting facts. */
    event?: Fact;
    extra?: Fact[];
  };
  /** Fan lore: a nickname, or a running joke's name and the run's length. */
  lore?: { title: string; run?: number };
}

const cite = (f: Fact | undefined, text: string) => (f ? [{ factId: f.id, text }] : []);
const surname = (n: string) => n.split(" ").at(-1) ?? n;
const possessive = (n: string) => (n.endsWith("s") ? `${n}'` : `${n}'s`);

function resultPhrase(s: WriteSpec): string {
  const sc = `${s.goalsFor}–${s.goalsAgainst}`;
  return s.result === "W"
    ? `${s.team} beat ${s.opponent} ${sc}`
    : s.result === "L"
      ? `${s.team} lost ${sc} to ${s.opponent}`
      : `${s.team} drew ${sc} with ${s.opponent}`;
}

export function offlineDraft(s: WriteSpec): PostDraft {
  const r = stream(`story/1:writer:${s.key}`);
  const v = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  // Only what the record shows: a single new starter is named; otherwise nothing is said about who came in.
  const repl = s.replacements.length === 1 ? `, and ${s.replacements[0]} started instead` : "";
  const goals = `${s.goalsBefore} league goal${s.goalsBefore === 1 ? "" : "s"}`;
  switch (s.role) {
    case "critic":
      return {
        title: v([
          `Where was ${s.player}?`,
          `Benching ${surname(s.player)} makes no sense`,
          `Leave out our top scorer? Really?`,
        ]),
        body: [
          `${resultPhrase(s)}, and ${s.player} didn't start. That's our leading scorer, with ${goals} this season${repl}.`,
          `No reason for it is on the record, so I won't make one up. I just don't get it.`,
          v([
            `I reckon ${surname(s.player)} is back in the side next match. They have to be.`,
            `Mark my words: ${surname(s.player)} starts next time, or this gets ugly.`,
          ]),
        ].join("\n\n"),
        citations: [
          ...cite(s.facts.score, "The result"),
          ...cite(s.facts.lineup, `${s.player} wasn't in the starting side`),
          ...cite(s.facts.scorer, `${s.player}'s goals this season`),
        ],
      };
    case "defender":
      return {
        title: v([
          s.replacements.length === 1 ? `We back ${s.replacements[0]}` : "We back whoever wears the shirt",
          "One match doesn't make a season",
        ]),
        body: [
          `${s.outletName} backs every player who pulls on the shirt. ${s.replacements.length === 1 ? `${s.replacements[0]} started against ${s.opponent}` : `The side that started against ${s.opponent} deserved our support`}, and one result doesn't change that.`,
          `${s.player} has given this club ${goals} this season and will get their chance again. Judge the season, not a match, and leave the shouting to others.`,
        ].join("\n\n"),
        citations: [...cite(s.facts.lineup, "Who started"), ...cite(s.facts.scorer, `${s.player}'s goals this season`)],
      };
    case "analyst":
      return {
        title: v([`It wasn't the lineup that decided it for ${s.team}`, `Look past the selection row at ${s.team}`]),
        body: [
          `Everyone is talking about ${s.player} not starting. I'd look at the setup first.`,
          [s.facts.tactics?.statement, s.facts.shots?.statement, s.facts.possession?.statement]
            .filter(Boolean)
            .map((x) => `${x}.`)
            .join(" "),
          `One name on the team sheet is a single variable. The shape is the thing that repeats every week, and that's where I'd start.`,
        ]
          .filter(Boolean)
          .join("\n\n"),
        citations: [
          ...cite(s.facts.tactics, "The recorded setup"),
          ...cite(s.facts.shots, "Shots"),
          ...cite(s.facts.possession, "Possession"),
        ],
      };
    case "critic-again":
      return {
        title: v([`Still no ${s.player}`, `Two matches now without ${surname(s.player)}`]),
        body: [
          `${resultPhrase(s)}, and ${s.player} didn't start again. ${goals} this season, and they're watching.`,
          `Still no reason on the record. I said they'd be back by now, and I was wrong about that, which somehow makes it worse.`,
        ].join("\n\n"),
        citations: [
          ...cite(s.facts.score, "The result"),
          ...cite(s.facts.lineup, `${s.player} wasn't in the starting side`),
          ...cite(s.facts.scorer, `${s.player}'s goals this season`),
        ],
      };
    case "revisit-right": {
      const scored = (s.goalsInMatch ?? 0) > 0;
      return {
        title: scored ? `${s.player} is back, and scoring` : `${s.player} is back in the side`,
        body: [
          `Last time out I said ${s.player} would be back in the side. ${s.player} started this time${scored ? ` and scored${(s.goalsInMatch ?? 0) > 1 ? ` ${s.goalsInMatch}` : ""}` : ""}, and ${resultPhrase(s)}.`,
          scored
            ? `I'm not going to pretend I knew they'd score. But the record speaks for itself, and my first take stays up next to this one.`
            : `No goal this time, so I'll keep the celebrating short. The first take stays up next to this one.`,
        ].join("\n\n"),
        citations: [
          ...cite(s.facts.score, "The result"),
          ...cite(s.facts.lineup, `${s.player} started`),
          ...(scored ? cite(s.facts.goal, `${s.player}'s goal`) : []),
        ],
      };
    }
    case "revisit-wrong":
      return {
        title: `I got ${surname(s.player)} wrong`,
        body: [
          `I said ${s.player} would start this match. They didn't: ${s.player} wasn't in the side again.`,
          `So that one's on me. The prediction stays up, marked wrong, and I'll be more careful about calling selections I know nothing about.`,
        ].join("\n\n"),
        citations: [...cite(s.facts.lineup, `${s.player} wasn't in the starting side`)],
      };
    case "pundit": {
      const seasons = (s.facts.career?.value as { seasons?: number } | undefined)?.seasons ?? 0;
      return {
        title: v([`I've been in that dressing room: ${s.team} and ${surname(s.player)}`, `A word on my old club`]),
        body: [
          `I played for ${s.team} for ${seasons} season${seasons === 1 ? "" : "s"}, so I'll say this carefully. ${resultPhrase(s)}, and ${s.player}, the club's leading scorer, didn't start.`,
          `From the outside, I'd want my top scorer on the pitch. But I don't know what the manager saw this week, and nor does anyone else. Give it a match before anyone calls it a crisis.`,
        ].join("\n\n"),
        citations: [
          ...cite(s.facts.career, `My seasons at ${s.team}`),
          ...cite(s.facts.score, "The result"),
          ...cite(s.facts.lineup, `${s.player} wasn't in the starting side`),
        ],
      };
    }
    case "insider": {
      const ev = s.facts.event!;
      return {
        title: v([
          `Done deal: ${s.player} to ${s.team}`,
          `Confirmed: ${s.player} joins ${s.team}`,
          `${s.player} has moved`,
        ]),
        body: [
          `${ev.statement}.`,
          v([
            "That's the part on record. The rest is what both clubs do with it, and we'll find out on the pitch.",
            "You heard the chatter. This is the bit that's signed.",
            "No sources needed for this one: it's on the record.",
          ]),
        ].join("\n\n"),
        citations: cite(ev, "The move, on record"),
      };
    }
    case "signing": {
      const ev = s.facts.event!;
      return {
        title: v([`Welcome to ${s.team}, ${s.player}`, `${surname(s.player)} is one of ours now`]),
        body: [
          `${ev.statement}.`,
          v([
            `I'll judge ${surname(s.player)} on the pitch like everyone else, but I like it.`,
            `New faces bring new hope. Let's see what ${surname(s.player)} can do in our colours.`,
          ]),
        ].join("\n\n"),
        citations: cite(ev, "The signing"),
      };
    }
    case "finance-watch": {
      const ev = s.facts.event!;
      return {
        title: v([`Follow the money: ${s.team}`, `${possessive(s.team)} books just changed`]),
        body: [
          `${ev.statement}.`,
          v([
            "That doesn't decide a season on its own, but it does narrow the options. The league's rules will set what comes next.",
            "I'll keep an eye on what it means for the wage bill and the next window. The rules, not rumours, decide the rest.",
          ]),
        ].join("\n\n"),
        citations: cite(ev, "On record"),
      };
    }
    case "worry": {
      const ev = s.facts.event!;
      return {
        title: v(["We stand by the club", "Our club needs us now"]),
        body: [
          `${ev.statement}.`,
          `${s.outletName} won't add to the noise. We'll be there next match, as we always are, and we ask everyone who cares about this club to do the same.`,
        ].join("\n\n"),
        citations: cite(ev, "On record"),
      };
    }
    case "cult-hero": {
      const ev = s.facts.event!;
      const nick = s.lore!.title;
      return {
        title: v([`All hail ${nick}`, `${nick}: a cult hero is born`, `We've got a new hero, and a name for them`]),
        body: [
          `${ev.statement}.`,
          v([
            `Not the top scorer, but the one who turns up when it counts. From now on, ${s.player} is ${nick} round here.`,
            `Some players score goals. ${surname(s.player)} scores the ones that matter. ${nick}, and that's settled.`,
          ]),
        ].join("\n\n"),
        citations: cite(ev, "The winning goals"),
      };
    }
    case "running-joke": {
      const ev = s.facts.event!;
      const joke = s.lore!.title;
      return {
        title: v([`${s.team}: ${joke}, again`, `Breaking: ${joke} strike once more`, `A word from ${joke}`]),
        body: [
          `${ev.statement}.`,
          v([
            `Satire desk sources (us) confirm ${s.team} have applied to trademark ${joke}. Officials say nothing on the record rules it out.`,
            `At this point ${joke} isn't a run, it's a lifestyle. We look forward to next week's instalment.`,
            `${joke} would like to thank everyone who believed in them. Which was nobody, and yet here we are.`,
          ]),
        ].join("\n\n"),
        citations: cite(ev, "The run, on record"),
      };
    }
    case "running-joke-ends": {
      const ev = s.facts.event!;
      const joke = s.lore!.title;
      return {
        title: v([`Farewell, ${joke}`, `The end of ${joke}`]),
        body: [
          `${ev.statement}.`,
          `${joke} is survived by a grateful satire desk and a league table that finally makes sense. We'll miss it more than ${s.team} will.`,
        ].join("\n\n"),
        citations: cite(ev, "How it ended"),
      };
    }
    case "prospect": {
      const ev = s.facts.event!;
      return {
        title: v([`One to watch: ${s.player}`, `Prospect watch: ${s.player}`]),
        body: [
          `${ev.statement}.`,
          v([
            "Young players don't follow straight lines, so I won't promise anything. But the team sheets say the manager trusts them.",
            `Keep an eye on ${surname(s.player)}. It's early, and that's exactly why it's interesting.`,
          ]),
        ].join("\n\n"),
        citations: cite(ev, "Their season so far"),
      };
    }
    case "retrospective": {
      const ev = s.facts.event!;
      return {
        title: v(["The call that didn't land", "Looking back: a prediction the record answered"]),
        body: [
          `${ev.statement}.`,
          "Everyone gets calls wrong. The useful bit is saying so out loud, and the original post is still up for anyone who wants to check.",
        ].join("\n\n"),
        citations: cite(ev, "The call and how it turned out"),
      };
    }
    case "round-thread": {
      const scores = s.facts.scores ?? [];
      return {
        title: v(["That's the round done", "Full time across the league", "Round over: how it went"]),
        body: [
          scores
            .map((f) => `${f.statement.replace(/^Final score \(round \d+\): /, "").replace(/; .*$/, "")}.`)
            .join(" "),
          v([
            "Nothing that needs a crisis meeting this week. Back next round.",
            "A quiet one. Sometimes football is just football.",
            "No drama worth a thread of its own. See you next round.",
          ]),
        ].join("\n\n"),
        citations: scores.map((f) => ({ factId: f.id, text: "A result" })),
      };
    }
  }
}
