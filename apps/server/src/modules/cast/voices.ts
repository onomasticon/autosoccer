/**
 * The league's voices (media/1): outlets and the people behind them, for the directory and outlet
 * pages. Reads only; never calls a model.
 */
import {
  MEDIA_CONTRACT,
  type OutletProfile,
  type OutletResponse,
  type OutletSummary,
  type VoicesResponse,
} from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";

interface OutletRow {
  id: string;
  slug: string;
  name: string;
  kind: OutletSummary["kind"];
  profile: OutletProfile;
  reach: number;
  credibility: number;
  anonymous: boolean;
  team: OutletSummary["team"];
}

const OUTLETS = (db: Db) => db`(
  select o.id, o.slug, o.name, o.kind, o.profile, o.reach, o.credibility, o.anonymous, o.team_id, o.league_id,
    case when t.id is null then null else json_build_object('id', t.id, 'slug', t.slug, 'name', t.name,
      'shortName', t.short_name, 'colors', json_build_object('primary', t.primary_color, 'secondary', t.secondary_color),
      'crest', t.crest) end as team
  from outlets o left join teams t on t.id = o.team_id) o`;

const summary = (o: OutletRow): OutletSummary => ({
  slug: o.slug,
  name: o.name,
  kind: o.kind,
  team: o.team,
  tagline: o.profile.tagline,
  reach: o.reach,
  credibility: o.credibility,
  anonymous: o.anonymous,
});

/** The live league's outlets: league-wide ones, then each current club's. */
export async function voices(db: Db): Promise<VoicesResponse> {
  const [league] = await db<{ id: string }[]>`
    select l.id from leagues l join seasons s on s.league_id = l.id
    where l.status = 'active' order by s.created_at desc limit 1`;
  if (!league) return { contract: MEDIA_CONTRACT, league: [], clubs: [] };
  const rows = await db<(OutletRow & { team_id: string | null })[]>`
    select * from ${OUTLETS(db)} where o.league_id = ${league.id}
      and (o.team_id is null or o.team_id in (
        select st.team_id from season_teams st
        where st.season_id = (select id from seasons where league_id = ${league.id} order by created_at desc limit 1)))
    order by o.team_id nulls first, o.kind, o.name`;
  const clubs = new Map<string, VoicesResponse["clubs"][number]>();
  for (const r of rows.filter((r) => r.team)) {
    const c = clubs.get(r.team!.id) ?? { team: r.team!, outlets: [] };
    c.outlets.push(summary(r));
    clubs.set(r.team!.id, c);
  }
  return {
    contract: MEDIA_CONTRACT,
    league: rows.filter((r) => !r.team).map(summary),
    clubs: [...clubs.values()].sort((a, b) => a.team.name.localeCompare(b.team.name)),
  };
}

export async function outlet(db: Db, slug: string): Promise<OutletResponse | null> {
  const [o] = await db<OutletRow[]>`select * from ${OUTLETS(db)} where o.slug = ${slug}`;
  if (!o) return null;
  const members = o.anonymous
    ? []
    : await db<{ slug: string; name: string; kind: "person" | "ai"; title: string; former: boolean }[]>`
        select p.slug, p.name, p.kind, r.title,
          exists (select 1 from person_roles x where x.person_id = p.id and x.role = 'player') as former
        from person_roles r join people p on p.id = r.person_id
        where r.outlet_id = ${o.id} and r.ended_at is null
        order by case r.title when 'host' then 0 when 'editor' then 0 when 'chair' then 1 else 2 end, p.name`;
  return {
    contract: MEDIA_CONTRACT,
    outlet: { ...summary(o), profile: o.profile },
    members: members.map((m) => ({
      person: { slug: m.slug, name: m.name, kind: m.kind },
      title: m.title,
      note: m.former ? "A former player in the league, from the record." : null,
    })),
  };
}

/** A club's own outlets (its fan channel and supporter groups). */
export async function clubVoices(db: Db, teamId: string): Promise<OutletSummary[]> {
  const rows = await db<OutletRow[]>`select * from ${OUTLETS(db)} where o.team_id = ${teamId} order by o.kind, o.name`;
  return rows.map(summary);
}
