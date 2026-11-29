/**
 * Handing a club to another model (founding/handover). The operator replaces the model that runs a
 * founded club, e.g. one too costly to keep: the club keeps its identity, squad, finances, records and
 * founding charter (which still names the founder). The old founder becomes `handed_over`; the new
 * model joins as a founder that took the club over, and the club's manager switches to it.
 *
 * A club's model doesn't change mid-season (registry/1): once the club has played in a season that
 * isn't over, the handover is refused unless the operator overrides it (`midseason`).
 */
import type { Db } from "@autosoccer/db";
import { isAllocated, modelBySlug } from "../models/registry.ts";
import type { Founder } from "./service.ts";

export interface HandoverInput {
  league: string;
  /** The model (or founder slug) giving up the club. */
  from: string;
  /** The registry model taking it over. */
  to: string;
  reason: string;
  /** Allow it after the club has played in an unfinished season. */
  midseason?: boolean;
  /** Check everything and report the change, then roll it back. */
  dryRun?: boolean;
  now?: Date;
}

export interface HandoverResult {
  team: { id: string; slug: string; name: string };
  from: string;
  to: string;
  /** Matches the club has played in its unfinished season (non-zero only with `midseason`). */
  playedThisSeason: number;
  applied: boolean;
}

class DryRun extends Error {
  constructor(readonly result: HandoverResult) {
    super("dry run");
  }
}

export const founderSlug = (model: string) =>
  `founder-${model
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase()}`;

/** The note the new manager's memory starts from, so it knows which part of the club's record is its own. */
export const handoverNote = (from: string, at: Date) =>
  `You took this club over from ${from} on ${at.toISOString().slice(0, 10)}. Decisions, tactics and signings before that date were theirs; the club, squad and finances are now yours.`;

export async function handover(db: Db, input: HandoverInput): Promise<HandoverResult> {
  const now = input.now ?? new Date();
  const reason = input.reason.trim();
  if (!reason) throw new Error("give a reason for the handover (--reason)");
  const spec = modelBySlug(input.to);
  if (!spec) throw new Error(`not in the model registry: ${input.to}`);
  if (!isAllocated(spec)) throw new Error(`${input.to} is ${spec.status}: it isn't allocated a club`);
  if (spec.status !== "qualified")
    throw new Error(
      `${input.to} is a ${spec.status}: run its live qualification first (bun run models qualify --live)`,
    );
  try {
    return await db.begin(async (tx) => {
      const t = tx as unknown as Db;
      const [l] = await t<{ id: string; inaugural: { models?: string[] } | null }[]>`
        select id, inaugural from leagues where slug = ${input.league} for update`;
      if (!l) throw new Error(`no league ${input.league}`);
      const [old] = await t<Founder[]>`
        select * from founders where league_id = ${l.id} and (model = ${input.from} or slug = ${input.from}) for update`;
      if (!old) throw new Error(`no founder ${input.from} in this league`);
      if (old.status !== "founded" || !old.team_id) throw new Error(`${old.model} doesn't run a club`);
      if (old.model === input.to) throw new Error(`${input.to} already runs this club`);
      const [taken] = await t<{ status: string }[]>`
        select status from founders where league_id = ${l.id} and model = ${input.to}`;
      if (taken) throw new Error(`${input.to} is already a founder in this league (${taken.status})`);
      const [team] = await t<{ id: string; slug: string; name: string }[]>`
        select id, slug, name from teams where id = ${old.team_id}`;
      const [played] = await t<{ n: number }[]>`
        select count(*)::int as n from fixtures fx join seasons s on s.id = fx.season_id
        where s.league_id = ${l.id} and s.status in ('scheduled', 'active') and fx.status = 'completed'
          and ${old.team_id} in (fx.home_team_id, fx.away_team_id)`;
      if (played!.n > 0 && !input.midseason)
        throw new Error(
          `${team!.name} has played ${played!.n} match${played!.n === 1 ? "" : "es"} this season: a club's model doesn't change mid-season (pass --midseason to override)`,
        );
      const [manager] = await t<{ id: string; model: string }[]>`
        select id, model from manager_agents where team_id = ${old.team_id} for update`;
      if (!manager) throw new Error(`${team!.name} has no manager`);
      if (manager.model !== old.model)
        throw new Error(`${team!.name}'s manager runs ${manager.model}, not its founder ${old.model}`);

      await t`update founders set status = 'handed_over', team_id = null, handed_over_at = ${now},
        handover_reason = ${reason} where id = ${old.id}`;
      await t`insert into founders (league_id, slug, model, status, rounds, team_id, took_over_from)
        values (${l.id}, ${founderSlug(input.to)}, ${input.to}, 'founded', 0, ${old.team_id}, ${old.id})`;
      // The new model goes by its id until it names itself (founding/manager-name.ts).
      await t`update manager_agents set model = ${input.to}, name = ${input.to}, name_choice = null,
        memory = ${t.json({ summary: "", notes: [handoverNote(old.model, now)], updatedAt: now.toISOString() })},
        updated_at = now() where id = ${manager.id}`;
      if (l.inaugural?.models) {
        const models = l.inaugural.models.map((m) => (m === old.model ? input.to : m));
        await t`update leagues set inaugural = ${t.json({ ...l.inaugural, models } as never)} where id = ${l.id}`;
      }
      const result: HandoverResult = {
        team: team!,
        from: old.model,
        to: input.to,
        playedThisSeason: played!.n,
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
