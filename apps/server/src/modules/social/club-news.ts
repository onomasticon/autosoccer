/**
 * Club news (story/1, #204): what happened off the pitch since the previous round, from the record.
 *
 * - Signings: a contract signed through free agency or a completed transfer (with its fee). The
 *   league's transfer insider breaks it down; the buying club's fan channel welcomes the player.
 * - Finances: an emergency or support loan from the league lender, or a club entering
 *   administration. The finance creator explains it; the club's patient supporter group responds.
 *
 * Runs inside a round's processing, after the selection stories: same publishing budget, same
 * "one post per voice a round" rule, same writer and checks. Each post cites the event's own fact,
 * and nothing is said about why a club did it beyond what's on record.
 */
import type { EditorialFacts, Fact } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import type { StoryWriter } from "./model-writer.ts";
import { type Outlet, outletsFor, patient, voiceOf } from "./outlets.ts";
import { publishPost } from "./publish.ts";
import type { Role, WriteSpec } from "./writer.ts";

export interface ClubEvent {
  kind: "signing" | "transfer" | "loan" | "administration";
  key: string;
  teamId: string;
  team: string;
  player: string | null;
  fact: Fact;
  /** Higher first when the round's budget is short. */
  weight: number;
}

const cr = (n: number) =>
  n >= 1_000_000 ? `Ȼ${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}m` : `Ȼ${Math.round(n / 1000)}k`;

/** Club events recorded after `from` and up to `to` (the previous round's end and this one's). */
export async function clubEvents(db: Db, seasonId: string, from: Date | null, to: Date): Promise<ClubEvent[]> {
  const out: ClubEvent[] = [];
  const signings = await db<
    {
      id: string;
      via: "free_agent" | "transfer";
      team_id: string;
      team: string;
      player_id: string;
      player: string;
      wage: string;
      fee: string | null;
      seller: string | null;
      overall: number | null;
    }[]
  >`
    select c.id, c.via, c.team_id, t.name as team, p.id as player_id, p.name as player, c.wage_per_season::text as wage,
      b.fee::text as fee, st.name as seller,
      (select r.overall from player_ratings r where r.player_id = p.id order by r.created_at desc limit 1) as overall
    from player_contracts c join teams t on t.id = c.team_id join players p on p.id = c.player_id
    left join lateral (
      select b.fee, b.seller_team_id from transfer_bids b
      where b.player_id = c.player_id and b.buyer_team_id = c.team_id and b.status = 'completed'
      order by b.settled_at desc limit 1) b on c.via = 'transfer'
    left join teams st on st.id = b.seller_team_id
    where c.season_id = ${seasonId} and c.via in ('free_agent', 'transfer')
      and c.created_at <= ${to} and (${from}::timestamptz is null or c.created_at > ${from})`;
  for (const s of signings) {
    const transfer = s.via === "transfer" && s.fee !== null && s.seller;
    out.push({
      kind: transfer ? "transfer" : "signing",
      key: `contract:${s.id}`,
      teamId: s.team_id,
      team: s.team,
      player: s.player,
      weight: (transfer ? 100 : 0) + (s.overall ?? 0),
      fact: {
        id: `contract:${s.id}`,
        kind: "news",
        statement: transfer
          ? `${s.player} joined ${s.team} from ${s.seller} for a fee of ${cr(Number(s.fee))}`
          : `${s.player} signed for ${s.team} as a free agent, on ${cr(Number(s.wage))} a season`,
        value: { via: s.via, fee: s.fee ? Number(s.fee) : null, wage: Number(s.wage) },
        source: { table: "player_contracts", id: s.id },
      },
    });
  }
  const loans = await db<{ id: string; kind: string; team_id: string; team: string; principal: string; due: number }[]>`
    select l.id, l.kind, l.team_id, t.name as team, l.principal::text, l.due_season as due
    from club_loans l join teams t on t.id = l.team_id
    where l.season_id = ${seasonId} and l.kind in ('emergency', 'support')
      and l.created_at <= ${to} and (${from}::timestamptz is null or l.created_at > ${from})`;
  for (const l of loans)
    out.push({
      kind: "loan",
      key: `loan:${l.id}`,
      teamId: l.team_id,
      team: l.team,
      player: null,
      weight: 150,
      fact: {
        id: `loan:${l.id}`,
        kind: "news",
        statement: `${l.team} took an ${l.kind === "emergency" ? "emergency" : "support"} loan of ${cr(Number(l.principal))} from the league lender, due by the end of season ${l.due}`,
        value: { principal: Number(l.principal), due: l.due },
        source: { table: "club_loans", id: l.id },
      },
    });
  const admins = await db<{ id: string; team_id: string; team: string; debt: string }[]>`
    select a.id, a.team_id, t.name as team, a.debt_at_entry::text as debt
    from administrations a join teams t on t.id = a.team_id
    where a.entered_season_id = ${seasonId}
      and a.created_at <= ${to} and (${from}::timestamptz is null or a.created_at > ${from})`;
  for (const a of admins)
    out.push({
      kind: "administration",
      key: `administration:${a.id}`,
      teamId: a.team_id,
      team: a.team,
      player: null,
      weight: 200,
      fact: {
        id: `administration:${a.id}`,
        kind: "news",
        statement: `${a.team} entered administration with debts of ${cr(Number(a.debt))}`,
        value: { debt: Number(a.debt) },
        source: { table: "administrations", id: a.id },
      },
    });
  return out.sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key));
}

/** Most club-news posts in a round (within the round's overall budget). */
export const CLUB_NEWS_MAX = 3;

export async function processClubNews(
  db: Db,
  opts: {
    seasonId: string;
    round: number;
    from: Date | null;
    to: Date;
    writer: StoryWriter;
    /** Outlets that already spoke this round. */
    spoken: Set<string>;
    /** Posts left in the round's budget. */
    budget: number;
    now: Date;
  },
): Promise<Array<{ slug: string; outlet: string; role: Role }>> {
  const events = await clubEvents(db, opts.seasonId, opts.from, opts.to);
  if (!events.length || opts.budget <= 0) return [];
  const outlets = await outletsFor(db, opts.seasonId);
  const insider = outlets.find((o) => o.kind === "transfer-insider");
  const finance = outlets.find((o) => o.kind === "finance");
  const actions: Array<{ e: ClubEvent; outlet: Outlet; role: Role }> = [];
  for (const e of events) {
    const club = outlets.filter((o) => o.team_id === e.teamId);
    if (e.kind === "transfer" || e.kind === "signing") {
      if (insider && e.kind === "transfer") actions.push({ e, outlet: insider, role: "insider" });
      const channel = club.find((o) => o.kind === "fan-channel");
      if (channel) actions.push({ e, outlet: channel, role: "signing" });
      if (insider && e.kind === "signing") actions.push({ e, outlet: insider, role: "insider" });
    } else {
      if (finance) actions.push({ e, outlet: finance, role: "finance-watch" });
      const group = club.find(patient);
      if (group) actions.push({ e, outlet: group, role: "worry" });
    }
  }
  const out: Array<{ slug: string; outlet: string; role: Role }> = [];
  const max = Math.min(CLUB_NEWS_MAX, opts.budget);
  const asOf = new Date(opts.to.getTime() + 1);
  for (const a of actions) {
    if (out.length >= max) break;
    if (opts.spoken.has(a.outlet.id)) continue;
    const knowledge: EditorialFacts = {
      contract: "editorial-facts/1",
      seasonId: opts.seasonId,
      matchId: null,
      generatedFrom: { resultFinalHash: null, standingsAfterRound: opts.round },
      match: null,
      facts: [a.e.fact],
    };
    const spec: WriteSpec = {
      role: a.role,
      key: `${a.outlet.id}:${a.e.key}:${a.role}`,
      player: a.e.player ?? "",
      team: a.e.team,
      opponent: "",
      result: "D",
      goalsFor: 0,
      goalsAgainst: 0,
      goalsBefore: 0,
      replacements: [],
      outletName: a.outlet.name,
      facts: { event: a.e.fact },
    };
    const format = a.role === "worry" ? "statement" : a.role === "signing" ? "reaction" : "analysis";
    const label = a.role === "worry" ? "statement" : a.role === "signing" ? "opinion" : "analysis";
    const written = await opts.writer.write(spec, {
      seasonId: opts.seasonId,
      outlet: { id: a.outlet.id, name: a.outlet.name, kind: a.outlet.kind },
      ...(await voiceOf(db, a.outlet, [a.e.teamId])),
      format,
      label,
      knowledge,
    });
    const res = await publishPost(db, {
      outletId: a.outlet.id,
      authorPersonId: a.outlet.host,
      format,
      label,
      draft: written.draft,
      knowledge,
      fixtureIds: [],
      knowledgeAsOf: asOf,
      publishedAt: opts.now > asOf ? opts.now : asOf,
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
