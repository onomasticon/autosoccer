/**
 * The prompt audit: builds every manager's next pre-match prompt from the live database, exactly
 * as the worker would (no model is called), and checks it against the facts it was built from.
 * Run nightly against production (ops prompts:audit, .github/workflows/watch.yml) and after a
 * rollover in tests, so a manager misled by its own prompt shows up before it plays.
 *
 * Checks:
 *  - memory: unlabelled memory may only name rounds this season has reached and clubs in this season
 *  - rules: the prompt carries the words for the season's own rule versions (rules/text.ts), and no
 *    other insolvency version's
 *  - money: the wages the manager reads are the ones the club's finance page shows (and settlement pays)
 */
import { formatCredits } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { type FixtureCtx, type ManagerRow, managerFacts } from "../agents/facts.ts";
import { type ManagerFacts, managerSystem, preMatchPrompt } from "../agents/prompts.ts";
import { clubFinances } from "../finance/read.ts";
import { TEAMS, type TeamRow, toTeam } from "../mappers.ts";
import { describedRules, ruleText, UnknownRuleError } from "../rules/text.ts";

export interface AuditIssue {
  season: string;
  team: string;
  check: "memory-round" | "memory-club" | "rule-text" | "money";
  detail: string;
}

export interface PromptAudit {
  generatedAt: string;
  checked: number;
  issues: AuditIssue[];
}

/** Round numbers a memory mentions: "R23", "round 23", "Lesson after R7". */
export function roundsMentioned(text: string): number[] {
  return [...text.matchAll(/\b(?:R|round\s+)(\d{1,3})\b/gi)].map((m) => Number(m[1]));
}

/** The issues with one prompt, given the facts it was built from and the season around it. */
export function checkPrompt(
  facts: ManagerFacts,
  prompt: string,
  ctx: {
    season: { name: string; rounds: number; insolvencyRule: string | null };
    /** Clubs that exist but don't play this season (old names, other leagues). */
    otherClubs: string[];
    /** The wage bill the club's finance page shows, when the season has finances. */
    page: { perRound: number; remaining: number } | null;
  },
): Omit<AuditIssue, "season" | "team">[] {
  const issues: Omit<AuditIssue, "season" | "team">[] = [];
  const memory = facts.manager.memory;
  if (!memory.from) {
    // Unlabelled memory is presented as this season's: it can't know rounds not yet played.
    const text = [memory.summary, ...memory.notes].join("\n");
    // (The next round itself may be named: a note about the coming opponent.)
    const late = roundsMentioned(text).filter((n) => n > facts.fixture.round);
    if (late.length)
      issues.push({
        check: "memory-round",
        detail: `memory presented as this season's mentions round ${Math.max(...late)}, but round ${facts.fixture.round} is next (of ${ctx.season.rounds})`,
      });
    const foreign = ctx.otherClubs.filter((c) => c.length > 3 && text.includes(c));
    if (foreign.length)
      issues.push({
        check: "memory-club",
        detail: `memory presented as this season's names clubs not in ${ctx.season.name}: ${foreign.join(", ")}`,
      });
  }
  try {
    const own = ruleText("insolvency", ctx.season.insolvencyRule);
    if (facts.finances && own && !prompt.includes(own))
      issues.push({ check: "rule-text", detail: `prompt lacks the text for ${ctx.season.insolvencyRule}` });
    for (const v of describedRules("insolvency"))
      if (v !== ctx.season.insolvencyRule && prompt.includes(ruleText("insolvency", v)))
        issues.push({
          check: "rule-text",
          detail: `prompt describes ${v}; the season runs ${ctx.season.insolvencyRule}`,
        });
  } catch (e) {
    if (!(e instanceof UnknownRuleError)) throw e;
    issues.push({ check: "rule-text", detail: e.message });
  }
  const told = facts.finances;
  if (told && ctx.page && (told.payrollPerRound !== ctx.page.perRound || told.remainingPayroll !== ctx.page.remaining))
    issues.push({
      check: "money",
      detail: `told wages ${formatCredits(told.payrollPerRound)} a round (${formatCredits(told.remainingPayroll)} still due); the finance page shows ${formatCredits(ctx.page.perRound)} (${formatCredits(ctx.page.remaining)})`,
    });
  return issues;
}

/** Audits the next pre-match prompt of every club in every active season (or one season). */
export async function auditPrompts(db: Db, opts: { seasonId?: string } = {}): Promise<PromptAudit> {
  const seasons = await db<{ id: string; name: string; insolvency_rule: string | null; rounds: number }[]>`
    select s.id, s.name, s.insolvency_rule,
      (select count(distinct round)::int from fixtures f where f.season_id = s.id) as rounds
    from seasons s
    where ${opts.seasonId ? db`s.id = ${opts.seasonId}` : db`s.status = 'active'`}`;
  const issues: AuditIssue[] = [];
  let checked = 0;
  for (const s of seasons) {
    const fixtures = await db<FixtureCtx[]>`
      select id, season_id, round, home_team_id, away_team_id from fixtures
      where season_id = ${s.id} and status = 'scheduled'
        and round = (select min(round) from fixtures where season_id = ${s.id} and status = 'scheduled')`;
    const others = (
      await db<{ name: string }[]>`
        select name from teams where id not in (select team_id from season_teams where season_id = ${s.id})`
    ).map((t) => t.name);
    for (const fx of fixtures)
      for (const teamId of [fx.home_team_id, fx.away_team_id]) {
        const [manager] = await db<ManagerRow[]>`select * from manager_agents where team_id = ${teamId}`;
        const [team] = await db<TeamRow[]>`select * from ${TEAMS(db)} where id = ${teamId}`;
        if (!manager || !team) continue;
        const where = { season: s.name, team: team.name };
        try {
          const facts = await managerFacts(db, fx, teamId, manager, { includeRound: false });
          const prompt = `${managerSystem(facts.manager, facts.team.name, facts.format.playersPerTeam)}\n\n${preMatchPrompt(facts)}`;
          const page = facts.finances ? (await clubFinances(db, toTeam(team))).payroll : null;
          for (const i of checkPrompt(facts, prompt, {
            season: { name: s.name, rounds: s.rounds, insolvencyRule: s.insolvency_rule },
            otherClubs: others,
            page,
          }))
            issues.push({ ...where, ...i });
        } catch (e) {
          // A prompt that can't be built at all fails the club's run: report it the same way.
          issues.push({ ...where, check: "rule-text", detail: `prompt could not be built: ${(e as Error).message}` });
        }
        checked++;
      }
  }
  return { generatedAt: new Date().toISOString(), checked, issues };
}
