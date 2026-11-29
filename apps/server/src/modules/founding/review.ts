/**
 * founding/2: the league curates club identities. Founders choose their own; the operator approves
 * each proposal or turns it down with a reason the founder sees in its next round. Before a league's
 * first season exists, the operator can also send founded clubs back to choose again.
 *
 *   bun run leagues names --league founders                       # proposals waiting, and who's where
 *   bun run leagues names --league founders --review on --confirm founders
 *   bun run leagues approve --league founders --founder <model> --confirm founders
 *   bun run leagues reject --league founders --founder <model> --reason "…" --confirm founders
 *   bun run leagues founding-round --league founders [--at <ISO>] --confirm founders
 *   bun run leagues refound --league founders (--founder <model> | --all) --reason "…" --confirm founders
 *   bun run leagues invite --league founders --model <model> [--replace <model>] --confirm founders
 */
import type { FoundingCharter } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { modelBySlug } from "../models/registry.ts";
import { type Founder, foundClub, inviteFounders } from "./service.ts";

interface DraftLeague {
  id: string;
  slug: string;
  status: string;
  inaugural: { review?: boolean } | null;
  inaugural_season_id: string | null;
}

async function draftLeague(db: Db, slug: string): Promise<DraftLeague> {
  const [l] = await db<DraftLeague[]>`
    select id, slug, status, inaugural, inaugural_season_id from leagues where slug = ${slug} for update`;
  if (!l) throw new Error(`no league ${slug}`);
  if (l.status !== "draft" || !l.inaugural) throw new Error(`${slug} isn't a draft league in its inaugural phase`);
  return l;
}

/** A founder by its registry model ("anthropic/claude-opus-5-5") or its slug. */
async function founderOf(db: Db, leagueId: string, who: string): Promise<Founder> {
  const [f] = await db<Founder[]>`
    select * from founders where league_id = ${leagueId} and (model = ${who} or slug = ${who})`;
  if (!f) throw new Error(`no founder ${who} in this league`);
  return f;
}

export interface Proposal {
  founder: string;
  model: string;
  round: number;
  charter: FoundingCharter;
}

export interface NamesReport {
  review: boolean;
  proposals: Proposal[];
  founded: Array<{ model: string; name: string }>;
  invited: string[];
  awaiting: string[];
  nextRound: { round: number; opensAt: Date } | null;
}

export async function namesReport(db: Db, slug: string): Promise<NamesReport> {
  const [l] = await db<
    DraftLeague[]
  >`select id, slug, status, inaugural, inaugural_season_id from leagues where slug = ${slug}`;
  if (!l) throw new Error(`no league ${slug}`);
  const proposals = await db<Proposal[]>`
    select f.slug as founder, f.model, s.round, s.charter from founding_submissions s join founders f on f.id = s.founder_id
    where f.league_id = ${l.id} and s.review = 'pending' order by f.model`;
  const founded = await db<{ model: string; name: string }[]>`
    select f.model, t.name from founders f join teams t on t.id = f.team_id where f.league_id = ${l.id} order by t.name`;
  const by = async (status: string) =>
    (
      await db<
        { model: string }[]
      >`select model from founders where league_id = ${l.id} and status = ${status} order by model`
    ).map((r) => r.model);
  const [next] = await db<{ round: number; opens_at: Date }[]>`
    select round, opens_at from league_phases where league_id = ${l.id} and kind = 'founding' and status = 'pending'
    order by round limit 1`;
  return {
    review: !!l.inaugural?.review,
    proposals,
    founded,
    invited: await by("invited"),
    awaiting: await by("awaiting"),
    nextRound: next ? { round: next.round, opensAt: next.opens_at } : null,
  };
}

/** Turns operator review on or off for a draft league's founding (founding/2). */
export async function setReview(db: Db, slug: string, on: boolean): Promise<void> {
  await db.begin(async (tx) => {
    const t = tx as unknown as Db;
    const l = await draftLeague(t, slug);
    await t`update leagues set inaugural = ${t.json({ ...l.inaugural, review: on } as never)} where id = ${l.id}`;
  });
}

/** Founds the club a pending proposal describes. */
export async function approve(db: Db, slug: string, who: string): Promise<string> {
  return db.begin(async (tx) => {
    const t = tx as unknown as Db;
    const l = await draftLeague(t, slug);
    const f = await founderOf(t, l.id, who);
    const [s] = await t<{ id: string; round: number; charter: FoundingCharter; provider: string; model: string }[]>`
      select id, round, charter, provider, model from founding_submissions where founder_id = ${f.id} and review = 'pending'`;
    if (!s || f.status !== "proposed") throw new Error(`${f.model} has no proposal waiting`);
    await t`update founding_submissions set review = 'approved', reviewed_at = now() where id = ${s.id}`;
    await foundClub(t, l.id, f, s.charter, {
      submission: s.id,
      round: s.round,
      provider: s.provider,
      servedBy: s.model,
      approvedBy: "operator",
    });
    return s.charter.name;
  });
}

/**
 * The next founding round that hasn't run: opened at `at` (default now). If every scheduled round has
 * run, a new one is added. Founders that ran out of rounds (awaiting) are invited again.
 */
async function nextFoundingRound(
  t: Db,
  leagueId: string,
  at: Date,
  opts: { reinvite?: boolean } = {},
): Promise<{ round: number; opensAt: Date }> {
  if (opts.reinvite !== false)
    await t`update founders set status = 'invited' where league_id = ${leagueId} and status = 'awaiting'`;
  const [pending] = await t<{ round: number; opens_at: Date }[]>`
    select round, opens_at from league_phases where league_id = ${leagueId} and kind = 'founding' and status = 'pending'
    order by round limit 1`;
  if (pending) {
    // Only ever brought forward: an earlier time already set stands.
    if (at < pending.opens_at)
      await t`update league_phases set opens_at = ${at} where league_id = ${leagueId} and kind = 'founding' and round = ${pending.round}`;
    return { round: pending.round, opensAt: at < pending.opens_at ? at : pending.opens_at };
  }
  const [last] = await t<{ n: number }[]>`
    select coalesce(max(round), 0)::int as n from league_phases where league_id = ${leagueId} and kind = 'founding'`;
  const round = last!.n + 1;
  await t`insert into league_phases (league_id, kind, round, opens_at) values (${leagueId}, 'founding', ${round}, ${at})`;
  return { round, opensAt: at };
}

/** Opens the next founding round now (or at `at`): for founders still to found a club. */
export async function openFoundingRound(db: Db, slug: string, at = new Date()) {
  return db.begin(async (tx) => {
    const t = tx as unknown as Db;
    const l = await draftLeague(t, slug);
    if (l.inaugural_season_id) throw new Error("season 1 exists: founding is over");
    return nextFoundingRound(t, l.id, at);
  });
}

/** A rejected founder's next chance comes this long after the rejection, so a batch of reviews shares a round. */
export const REJECT_GRACE_MINUTES = 10;

/** Turns a proposal down. The founder sees the reason and tries again in the next founding round. */
export async function reject(db: Db, slug: string, who: string, reason: string, now = new Date()) {
  if (!reason.trim()) throw new Error("give the founder a reason (--reason)");
  return db.begin(async (tx) => {
    const t = tx as unknown as Db;
    const l = await draftLeague(t, slug);
    const f = await founderOf(t, l.id, who);
    const [s] = await t<{ id: string; charter: FoundingCharter }[]>`
      select id, charter from founding_submissions where founder_id = ${f.id} and review = 'pending'`;
    if (!s || f.status !== "proposed") throw new Error(`${f.model} has no proposal waiting`);
    await t`update founding_submissions set review = 'rejected', reviewed_at = now(), accepted = false,
      reasons = ${t.json([`the league didn't approve this club: ${reason.trim()}`])} where id = ${s.id}`;
    await t`update founders set status = 'invited' where id = ${f.id}`;
    const next = await nextFoundingRound(t, l.id, new Date(now.getTime() + REJECT_GRACE_MINUTES * 60_000));
    return { name: s.charter.name, next };
  });
}

/**
 * Sends founded clubs back to choose again, before season 1 exists: their charter, team and manager
 * are removed (the submissions stay on record, the accepted one marked as withdrawn with the reason).
 */
export async function refound(db: Db, slug: string, who: string[] | "all", reason: string, now = new Date()) {
  if (!reason.trim()) throw new Error("give the founders a reason (--reason)");
  return db.begin(async (tx) => {
    const t = tx as unknown as Db;
    const l = await draftLeague(t, slug);
    if (l.inaugural_season_id) throw new Error("season 1 exists: its clubs can no longer be re-founded");
    const founders =
      who === "all"
        ? await t<Founder[]>`select * from founders where league_id = ${l.id} and status = 'founded' order by model`
        : await Promise.all(who.map((w) => founderOf(t, l.id, w)));
    const names: string[] = [];
    await t`select set_config('autosoccer.refound', 'on', true)`;
    for (const f of founders) {
      if (f.status !== "founded" || !f.team_id) throw new Error(`${f.model} hasn't founded a club`);
      const [c] = await t<{ charter: FoundingCharter; provenance: { submission: string } }[]>`
        select charter, provenance from club_charters where founder_id = ${f.id}`;
      if (!c) throw new Error(`${f.model} took its club over from another founder: it can't re-found it`);
      await t`update founders set status = 'invited', team_id = null where id = ${f.id}`;
      await t`delete from manager_agents where team_id = ${f.team_id}`;
      await t`delete from club_charters where founder_id = ${f.id}`;
      await t`delete from team_identities where team_id = ${f.team_id}`;
      await t`delete from teams where id = ${f.team_id}`;
      await t`update founding_submissions set review = 'rejected', reviewed_at = now(), accepted = false,
        reasons = ${t.json([`the league asked you to found your club again: ${reason.trim()}`])}
        where id = ${c!.provenance.submission}`;
      names.push(c!.charter.name);
    }
    await t`select set_config('autosoccer.refound', 'off', true)`;
    const next = await nextFoundingRound(t, l.id, now);
    return { names, next };
  });
}

/**
 * Invites another founder model (e.g. the registry's reserve) before season 1 exists, optionally
 * withdrawing one that hasn't founded a club, so the league keeps an even number of clubs. The new
 * founder answers in a founding round opened now.
 */
export async function inviteFounder(db: Db, slug: string, model: string, replace?: string, now = new Date()) {
  if (!modelBySlug(model)) throw new Error(`not in the model registry: ${model}`);
  return db.begin(async (tx) => {
    const t = tx as unknown as Db;
    const l = await draftLeague(t, slug);
    if (l.inaugural_season_id) throw new Error("season 1 exists: founding is over");
    if (replace) {
      const old = await founderOf(t, l.id, replace);
      if (old.status === "founded" || old.status === "proposed")
        throw new Error(`${old.model} has a club or a proposal: it can't be withdrawn`);
      await t`update founders set status = 'withdrawn' where id = ${old.id}`;
    }
    await inviteFounders(t, l.id, [model]);
    const settings = l.inaugural as { models?: string[] };
    const models = [...new Set([...(settings.models ?? []), model])].filter((m) => m !== replace);
    await t`update leagues set inaugural = ${t.json({ ...settings, models } as never)} where id = ${l.id}`;
    return nextFoundingRound(t, l.id, now, { reinvite: false });
  });
}
