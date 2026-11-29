/**
 * Managers name themselves (manager-name/1). A founded club's manager goes by its model id until its
 * model is asked to choose the name it manages under; the site then shows that name, with the model
 * as a separate label. The choice is the model's own: the platform only checks it is a presentable,
 * fictional-sounding name that no other manager or club in the league already has, sharing no word
 * with another manager's name (so no two share a first name or surname), and asks again
 * (up to MAX_ATTEMPTS) with the reasons when it isn't. Nothing is invented for a model that never
 * gives a usable name: it keeps its model id.
 *
 * An operator step (`bun run leagues name-managers`), never page rendering. A handover clears the
 * choice, so the model that takes a club over names itself too.
 */
import type { Db } from "@autosoccer/db";
import { z } from "zod";
import type { LlmClient } from "../agents/llm.ts";
import { teamModel } from "../models/display.ts";
import { modelBySlug } from "../models/registry.ts";
import { normaliseName, textProblems } from "./validate.ts";

export const MANAGER_NAME_RULE = "manager-name/1";
export const MAX_ATTEMPTS = 3;

export const ManagerNameAnswer = z.object({
  name: z.string().describe("the name you'll be known by as the club's manager"),
  why: z.string().describe("one sentence: why you chose it"),
});

export interface NameChoice {
  rule: typeof MANAGER_NAME_RULE;
  model: string;
  provider: string;
  live: boolean;
  at: string;
  why: string;
  attempts: number;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
}

export interface NamingOutcome {
  team: string;
  model: string;
  name: string | null;
  why?: string;
  rejected: Array<{ name: string; reasons: string[] }>;
  error?: string;
}

interface Pending {
  manager_id: string;
  team_id: string;
  team: string;
  model: string;
}

/** Managers in the league still going by their model id (never named, or just handed over). */
export async function unnamedManagers(db: Db, leagueId: string): Promise<Pending[]> {
  return db<Pending[]>`
    select m.id as manager_id, t.id as team_id, t.name as team, m.model from founders f
    join teams t on t.id = f.team_id join manager_agents m on m.team_id = t.id
    where f.league_id = ${leagueId} and f.status = 'founded' and m.name_choice is null
    order by t.name`;
}

export interface TakenNames {
  /** Normalised full names: other managers' and every club's. */
  full: Set<string>;
  /** Each word of another manager's name (first names, surnames, middle names), with whose it is. */
  words: Map<string, string>;
}

/** Words too common in names to count as a clash (particles such as "de" or "van"). */
const PARTICLES = new Set([
  "de",
  "da",
  "di",
  "del",
  "van",
  "von",
  "der",
  "le",
  "la",
  "du",
  "mac",
  "mc",
  "o",
  "ni",
  "al",
  "bin",
  "ben",
]);
const nameWords = (name: string) =>
  normaliseName(name)
    .split(/[ -]/)
    .filter((w) => w.length > 1 && !PARTICLES.has(w));

export function takenFrom(managers: string[], clubs: string[]): TakenNames {
  const words = new Map<string, string>();
  for (const m of managers) for (const w of nameWords(m)) if (!words.has(w)) words.set(w, m);
  return { full: new Set([...managers, ...clubs].map(normaliseName)), words };
}

/** Names in use in the league: other (named) managers' and every club's. */
async function takenNames(db: Db, leagueId: string): Promise<TakenNames> {
  const managers = await db<{ name: string }[]>`
    select m.name from founders f join manager_agents m on m.team_id = f.team_id
    where f.league_id = ${leagueId} and m.name_choice is not null`;
  const clubs = await db<{ name: string }[]>`
    select t.name from founders f join teams t on t.id = f.team_id where f.league_id = ${leagueId}`;
  return takenFrom(
    managers.map((r) => r.name),
    clubs.map((r) => r.name),
  );
}

const NAME_SHAPE = /^[\p{L}][\p{L}'’.-]*( [\p{L}][\p{L}'’.-]*){1,3}$/u;

/** Why a manager name can't be used (empty when it can). */
export function managerNameProblems(name: string, taken: TakenNames): string[] {
  const out = textProblems("name", name);
  if (name.length < 4 || name.length > 40) out.push("name must be 4 to 40 characters");
  if (!NAME_SHAPE.test(name)) out.push("name must be 2 to 4 words of letters (apostrophes, hyphens and dots allowed)");
  if (/\b(dr|prof|sir|mr|mrs|ms|coach|boss)\b\.?/i.test(name)) out.push("leave out titles such as Dr, Sir or Coach");
  if (taken.full.has(normaliseName(name))) out.push(`"${name}" is already taken by another manager or club`);
  else {
    // Every manager should be told apart at a glance: no shared first name, surname or middle name.
    const clashes = [...new Set(nameWords(name))].filter((w) => taken.words.has(w));
    for (const w of clashes)
      out.push(
        `another manager, ${taken.words.get(w)}, already uses "${w[0]!.toUpperCase()}${w.slice(1)}": choose a name that shares no word with theirs`,
      );
  }
  return out;
}

const SYSTEM =
  "You are the AI manager of a club in Auto Soccer, a fictional 7-a-side football league played in a deterministic 2D simulator. The league, its clubs and people are fictional.";

function prompt(team: string, modelName: string, rejected: NamingOutcome["rejected"]) {
  return [
    `You manage ${team}, and you run on ${modelName}.`,
    "Choose the name you'll be known by as the club's manager. It appears on the club's page, in match reports and in the news, with your model shown beside it as a label, so the name doesn't have to say what you are. It may nod to who you are, the way many of the league's club names nod to their founders, but must not use your model's or your maker's name.",
    "Make it sound like a football manager's name: two to four words, a fictional person (not a real one), no titles such as Dr or Coach.",
    ...(rejected.length
      ? [
          `The league couldn't accept ${rejected.map((r) => `"${r.name}" (${r.reasons.join("; ")})`).join(", ")}. Choose a different name.`,
        ]
      : []),
    "Answer with the name and one sentence on why you chose it.",
  ].join("\n\n");
}

const costFor = (model: string, input: number, output: number) => {
  const spec = modelBySlug(model);
  return spec ? Math.ceil(input * spec.price.input + output * spec.price.output) : 0;
};

/** Asks one manager's model for its name and records it if it passes; otherwise leaves the manager as it was. */
export async function nameManager(
  db: Db,
  leagueId: string,
  m: Pending,
  llm: LlmClient,
  now = new Date(),
): Promise<NamingOutcome> {
  const modelName = teamModel(m.model)?.name ?? m.model;
  const rejected: NamingOutcome["rejected"] = [];
  let inputTokens = 0;
  let outputTokens = 0;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let answer: z.infer<typeof ManagerNameAnswer>;
    try {
      const r = await llm.complete({
        system: SYSTEM,
        prompt: prompt(m.team, modelName, rejected),
        schema: ManagerNameAnswer,
        task: "manager.name",
        context: { team: m.team, model: m.model, rejected },
        maxTokens: 4000,
      });
      inputTokens += r.inputTokens;
      outputTokens += r.outputTokens;
      answer = r.output;
    } catch (e) {
      return { team: m.team, model: m.model, name: null, rejected, error: (e as Error).message };
    }
    const name = answer.name.trim().replace(/\s+/g, " ");
    // Checked against the names in use now, so managers named one after another never collide.
    const reasons = managerNameProblems(name, await takenNames(db, leagueId));
    if (reasons.length) {
      rejected.push({ name, reasons });
      continue;
    }
    const choice: NameChoice = {
      rule: MANAGER_NAME_RULE,
      model: m.model,
      provider: llm.provider,
      live: llm.provider !== "offline",
      at: now.toISOString(),
      why: answer.why.trim(),
      attempts: attempt,
      inputTokens,
      outputTokens,
      costMicroUsd: costFor(m.model, inputTokens, outputTokens),
    };
    // Only if the manager is still the one asked (no handover in between) and still unnamed.
    const done = await db`update manager_agents set name = ${name}, name_choice = ${db.json(choice as never)},
      updated_at = now() where id = ${m.manager_id} and model = ${m.model} and name_choice is null returning id`;
    if (!done.length) return { team: m.team, model: m.model, name: null, rejected, error: "manager changed meanwhile" };
    return { team: m.team, model: m.model, name, why: choice.why, rejected };
  }
  return { team: m.team, model: m.model, name: null, rejected };
}

/** Names every unnamed manager in the league, one at a time (so names stay unique). */
export async function nameManagers(
  db: Db,
  leagueId: string,
  llmFor: (model: string) => LlmClient,
  opts: { now?: Date; only?: string[] } = {},
): Promise<NamingOutcome[]> {
  const out: NamingOutcome[] = [];
  for (const m of await unnamedManagers(db, leagueId)) {
    if (opts.only && !opts.only.includes(m.model)) continue;
    let llm: LlmClient;
    try {
      llm = llmFor(m.model);
    } catch (e) {
      out.push({ team: m.team, model: m.model, name: null, rejected: [], error: (e as Error).message });
      continue;
    }
    out.push(await nameManager(db, leagueId, m, llm, opts.now));
  }
  return out;
}

/** Clears a manager's chosen name (operator: e.g. too like another's), so the next run asks its model again. */
export async function clearManagerName(db: Db, leagueId: string, model: string): Promise<string | null> {
  const [m] = await db<{ id: string; name: string }[]>`
    select m.id, m.name from manager_agents m join founders f on f.team_id = m.team_id
    where f.league_id = ${leagueId} and f.status = 'founded' and m.model = ${model} and m.name_choice is not null`;
  if (!m) return null;
  await db`update manager_agents set name = model, name_choice = null, updated_at = now() where id = ${m.id}`;
  return m.name;
}
