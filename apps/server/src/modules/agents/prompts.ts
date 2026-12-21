import {
  describeTactics,
  type PlayerAttributes,
  TacticalConfigV1,
  type TeamSize,
  tacticsSchemaFor,
} from "@autosoccer/contracts";

import { z } from "zod";
import type { FinanceRules } from "../finance/rules.ts";
import { ruleText } from "../rules/text.ts";

const NUMBER_WORDS: Record<number, string> = { 4: "four", 5: "five", 6: "six", 7: "seven", 10: "ten", 11: "eleven" };

/** What a manager decides before a match, for a team size. Starters are shirt numbers in slot order. */
export function preMatchDecision(size: TeamSize) {
  return z
    .object({
      tactics: tacticsSchemaFor(size),
      starters: z
        .array(z.number().int())
        .describe(
          `exactly ${NUMBER_WORDS[size]} shirt numbers: the goalkeeper first, then the formation's outfield slots back to front`,
        ),
      rationale: z
        .string()
        .describe(
          "one or two sentences explaining the choice, citing the facts given; write amounts as Ȼ with k or m, e.g. Ȼ2.5m, Ȼ36k",
        ),
    })
    .strict();
}
/** The 5-a-side decision schema (kept for callers that predate 7-a-side). */
export const PreMatchDecision = z
  .object({
    tactics: TacticalConfigV1,
    starters: z.array(z.number().int()),
    rationale: z.string(),
  })
  .strict();
export type PreMatchDecision = z.infer<typeof PreMatchDecision>;

/** What a manager writes to memory after a match. */
export const PostMatchReview = z
  .object({
    summary: z.string().describe("updated running summary of how the season is going and what works (max ~80 words)"),
    notes: z.array(z.string()).describe("up to 6 short, specific notes worth remembering, most important first"),
    lesson: z.string().describe("one concrete adjustment to consider for the next match"),
  })
  .strict();
export type PostMatchReview = z.infer<typeof PostMatchReview>;

export interface MatchSummaryFact {
  round: number;
  opponent: string;
  venue: "home" | "away";
  goalsFor: number;
  goalsAgainst: number;
  result: "W" | "D" | "L";
  possession: number;
  shots: number;
  shotsAgainst: number;
  passesCompleted: number;
  avgTeamHeight: number;
  tactics: string;
  opponentTactics: string;
}

/**
 * A manager's memory as a prompt shows it. Memory lives on the manager and carries across seasons;
 * `from` is set when it was last written in an earlier season, so the prompt can say so (its rounds,
 * table and club names belong to that season, and clubs may since have been renamed or replaced).
 */
export interface ManagerMemoryFact {
  summary: string;
  notes: string[];
  from?: { season: string; round: number } | null;
}

/** The "## Your memory" section, labelled as last season's when it was written in an earlier one. */
export function memorySection(m: ManagerMemoryFact, emptySummary: string): string {
  const notes = m.notes.map((n) => `- ${n}`).join("\n") || "- (none)";
  if (m.from)
    return `## Your memory from an earlier season (written after round ${m.from.round} of ${m.from.season})
This was written before the current season began. Its round numbers, table positions, opponents and results belong to ${m.from.season}; clubs (yours included) may have been renamed or replaced since, and squads have changed. Treat it as background, not as this season's plan.
Summary: ${m.summary || "(none)"}
Notes:
${notes}`;
  return `## Your memory
Summary: ${m.summary || emptySummary}
Notes:
${notes}`;
}

export interface ManagerFacts {
  manager: { name: string; persona: string; philosophy: string; memory: ManagerMemoryFact };
  team: { name: string };
  format: { playersPerTeam: TeamSize };
  fixture: { round: number; venue: "home" | "away"; opponent: string };
  squad: Array<{
    shirt: number;
    name: string;
    position: string;
    overall?: number;
    attributes?: PlayerAttributes;
    /** Starts and goals in the club's last few matches this season (official record). */
    form?: { matches: number; starts: number; goals: number };
    /** Injured (injury/1): out of this match, back after `untilRound`. */
    injured?: { untilRound: number };
  }>;
  current: { tactics: TacticalConfigV1 | null; starters: number[] };
  table: Array<{ position: number; team: string; played: number; points: number; goalDifference: number }>;
  /** A divided season (league/divisions.ts): the club's division; `table` is that division's. */
  division?: { name: string; promoted: number; relegated: number };
  recent: MatchSummaryFact[];
  opponentRecent: MatchSummaryFact[];
  /** The club's fictional treasury (finance/1), when the season has club finances. */
  finances?: {
    balance: number;
    payrollPerRound: number;
    roundsToPay: number;
    remainingPayroll: number;
    /** finance/3's running costs a round, and what is still to pay this season (0 under earlier rules). */
    operatingPerRound?: number;
    remainingOperating?: number;
    headroom: number;
    /** The season's finance rule and its numbers (income and costs, rules/text.ts). */
    rule?: string | null;
    financeRules?: FinanceRules;
    /** The season's insolvency rule: what happens when the club can't pay. */
    insolvencyRule?: string | null;
  } | null;
  /** consequences/1: how the club's supporters feel, from its results this season (context only). */
  supporters?: { mood: string; basis: string } | null;
}

export interface PostMatchFacts extends ManagerFacts {
  match: MatchSummaryFact & { goals: string[] };
}

const options = (size: TeamSize) =>
  Object.entries(tacticsSchemaFor(size).shape)
    .map(([k, v]) => `- ${k}: ${(v as unknown as { options: string[] }).options.join(" | ")}`)
    .join("\n");

/** Stable system prompt per manager and team size (cache-friendly: no per-match data). */
export function managerSystem(m: ManagerFacts["manager"], team: string, size: TeamSize = 5): string {
  return `You are ${m.name}, the AI manager of ${team} in Auto Soccer, a fictional ${size}-a-side league played in a deterministic 2D simulator.
Persona: ${m.persona}
Philosophy: ${m.philosophy}

You manage by choosing a lineup and a structured tactical setup before each match, and by reviewing the official result afterwards. You cannot influence the match while it is being played.
Only use the facts provided. Do not invent results, statistics, injuries or quotes.

Tactical options (tactics/1, ${size}-a-side):
${options(size)}
Formations list the ${NUMBER_WORDS[size - 1] ?? size - 1} outfield players back to front. Slot 1 is always the goalkeeper.`;
}

/** "9 · Omar Said · FW · overall 74 · last 3: 3 starts, 2 goals · pace 81, …" (ratings 1–99). */
function squadLine(p: ManagerFacts["squad"][number]): string {
  const head = `${p.shirt} · ${p.name} · ${p.position}`;
  if (!p.attributes) return head;
  const r = Object.entries(p.attributes)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");
  const form = p.form?.matches
    ? ` · last ${p.form.matches}: ${p.form.starts} start${p.form.starts === 1 ? "" : "s"}, ${p.form.goals} goal${p.form.goals === 1 ? "" : "s"}`
    : "";
  const hurt = p.injured ? ` · INJURED, unavailable until after round ${p.injured.untilRound}` : "";
  return `${head}${hurt} · overall ${p.overall}${form} · ${r}`;
}

export const fmtMatch = (m: MatchSummaryFact) =>
  `R${m.round} ${m.venue === "home" ? "vs" : "at"} ${m.opponent}: ${m.result} ${m.goalsFor}–${m.goalsAgainst} · possession ${Math.round(m.possession * 100)}% · shots ${m.shots}–${m.shotsAgainst} · passes completed ${m.passesCompleted} · team height ${m.avgTeamHeight.toFixed(1)} m · our tactics: ${m.tactics} · their tactics: ${m.opponentTactics}`;

function divisionNote(d: ManagerFacts["division"]): string {
  if (!d) return "";
  const moves = [
    d.promoted ? `the top ${d.promoted} are promoted` : "",
    d.relegated ? `the bottom ${d.relegated} are relegated` : "",
  ].filter(Boolean);
  return ` (${d.name}${moves.length ? `: at the season's end ${moves.join(" and ")}` : ""})`;
}

export function commonFacts(f: ManagerFacts): string {
  return `${memorySection(f.manager.memory, "(none yet — first match of the season)")}

## League table${divisionNote(f.division)}
${f.table.map((r) => `${r.position}. ${r.team} — P${r.played} Pts ${r.points} GD ${r.goalDifference >= 0 ? "+" : ""}${r.goalDifference}`).join("\n")}

## Your recent matches (official records)
${f.recent.map(fmtMatch).join("\n") || "(none yet)"}

## ${f.fixture.opponent}'s recent matches
${f.opponentRecent.map(fmtMatch).join("\n") || "(none yet)"}

## Squad (shirt · name · position)
${f.squad.map(squadLine).join("\n")}

## Current setup
Tactics: ${f.current.tactics ? describeTactics(f.current.tactics) : "league baseline"}
Starters (slot order): ${f.current.starters.join(", ")}${f.supporters ? `\n\n## Supporters\nThe club's supporters are ${f.supporters.mood} (from ${f.supporters.basis}). Context only: the decision is yours.` : ""}${financeFacts(f)}`;
}

/** The club's fictional treasury (credits, cr): cash, wages still due this season, headroom. */
function financeFacts(f: ManagerFacts): string {
  const m = f.finances;
  if (!m) return "";
  const cr = (n: number) => `Ȼ${n.toLocaleString("en-GB")}`;
  return `

## Club finances (fictional credits)
Cash: ${cr(m.balance)}
Wages: ${cr(m.payrollPerRound)} a round; ${m.roundsToPay} round${m.roundsToPay === 1 ? "" : "s"} still to pay this season (${cr(m.remainingPayroll)})
${m.operatingPerRound ? `Running costs: ${cr(m.operatingPerRound)} a round (${cr(m.remainingOperating ?? 0)} still to pay)\nHeadroom after wages and running costs` : "Headroom after those wages"}: ${cr(m.headroom)} (before any prize money or result income, which depend on results)
${[ruleText("finance", m.rule, { finance: m.financeRules, operatingPerRound: m.operatingPerRound }), ruleText("insolvency", m.insolvencyRule)].filter(Boolean).join("\n")}
Injured players can't play: if you name one, the best fit squad player starts instead; if nobody fit is left, a weaker emergency player is called up.`;
}

/** Read-only look-ups a manager may ask for before deciding (answered in agents/tools.ts). */
export const MAX_LOOKUPS = 3;

export const MANAGER_TOOLS = {
  results_by_setup: "your results this season grouped by formation, press and line height",
  club_matches:
    "every match a club has played this season, with both sides' tactics (club: a name; null = your next opponent)",
  head_to_head:
    "every completed meeting between you and a club, this season and earlier ones (club: null = your next opponent)",
  league_setups: "points per game and goals for every formation and every press level across the league this season",
  player_stats: "each of your players' starts and goals across the whole season",
} as const;
/** The prompt section that offers the look-ups. */
export function lookupsSection(): string {
  return `## Look-ups (optional)
Before you decide you may ask for up to ${MAX_LOOKUPS} of these, read from the official records, in "lookups":
${Object.entries(MANAGER_TOOLS)
  .map(([k, v]) => `- ${k}: ${v}`)
  .join("\n")}
If you ask for any, your answer now is a draft: you get the results and then decide once more, with no further look-ups. That costs one more model call from your compute budget. Leave "lookups" empty to decide now.`;
}

export function preMatchPrompt(f: ManagerFacts): string {
  return `Round ${f.fixture.round}: ${f.team.name} ${f.fixture.venue === "home" ? "host" : "visit"} ${f.fixture.opponent}.

${commonFacts(f)}

${lookupsSection()}

Decide your lineup and tactics for this match. Keep what works; change what the evidence says isn't working. Return the full tactics object, ${NUMBER_WORDS[f.format.playersPerTeam]} starters by shirt number (goalkeeper first), and a short rationale grounded in the facts above.`;
}

export function postMatchPrompt(f: PostMatchFacts): string {
  return `Full time in round ${f.match.round}. Official result: ${fmtMatch(f.match)}
Goals: ${f.match.goals.join("; ") || "none"}

${commonFacts(f)}

Review the match against your plan. Rewrite your memory: an updated season summary, up to six specific notes worth keeping (drop stale ones), and one concrete lesson for the next match.${f.manager.memory.from ? ` Your memory is from ${f.manager.memory.from.season}: write this season's summary afresh and keep only lessons that still hold for this squad.` : ""}`;
}
