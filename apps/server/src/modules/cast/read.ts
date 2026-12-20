/**
 * Person profiles (cast/1): a person's background, roles and relationships. Roles and teammates are
 * read from official records at request time; backgrounds were seeded once (persona.ts). Never calls
 * a model.
 */
import {
  CAST_CONTRACT,
  type Persona,
  type PersonProfile,
  type PersonRef,
  type PersonRole,
  type Relationship,
} from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { teamModel } from "../models/display.ts";

interface PersonRow {
  id: string;
  slug: string;
  name: string;
  kind: "person" | "ai";
  persona: Persona | null;
}

interface TeamRef {
  id: string;
  slug: string;
  name: string;
  shortName: string;
}

/** Roles around a club or league (cast/1 staff): they advise or enforce, never decide. */
const STAFF_ROLES = new Set<PersonRole["role"]>([
  "owner",
  "director",
  "assistant",
  "scout",
  "academy",
  "captain",
  "agent",
  "official",
]);

async function seasonRef(db: Db, seasonId: string) {
  const [s] = await db<{ slug: string; name: string }[]>`select slug, name from seasons where id = ${seasonId}`;
  return s ?? null;
}

const ref = (p: { slug: string; name: string; kind: "person" | "ai" }): PersonRef => ({
  slug: p.slug,
  name: p.name,
  kind: p.kind,
});

/** The person a player is (their slug), once cast sync has run. */
export async function personSlugForPlayer(db: Db, playerId: string): Promise<string | null> {
  const [r] = await db<{ slug: string }[]>`
    select p.slug from person_roles r join people p on p.id = r.person_id where r.player_id = ${playerId}`;
  return r?.slug ?? null;
}

/** The person managing a club now (its current model), once cast sync has run. */
export async function personSlugForManager(db: Db, teamId: string): Promise<string | null> {
  const [r] = await db<{ slug: string }[]>`
    select p.slug from person_roles r join people p on p.id = r.person_id
    join manager_agents m on m.id = r.manager_agent_id and m.model = r.model
    where r.team_id = ${teamId} and r.role = 'manager' and r.ended_at is null`;
  return r?.slug ?? null;
}

/** A player's clubs, one role per unbroken spell, from season registrations. */
async function playerRoles(db: Db, playerId: string): Promise<PersonRole[]> {
  const regs = await db<
    {
      team_id: string;
      team_slug: string;
      team_name: string;
      short_name: string;
      season_slug: string;
      season_name: string;
    }[]
  >`
    select r.team_id, t.slug as team_slug, t.name as team_name, t.short_name, s.slug as season_slug,
      s.name as season_name
    from player_registrations r join seasons s on s.id = r.season_id join teams t on t.id = r.team_id
    where r.player_id = ${playerId} order by s.created_at`;
  const [p] = await db<{ team_id: string | null; retired: boolean }[]>`
    select team_id, retired_season_id is not null as retired from players where id = ${playerId}`;
  const spells: PersonRole[] = [];
  let last: string | null = null;
  for (const r of regs) {
    const season = { slug: r.season_slug, name: r.season_name };
    if (r.team_id === last) spells.at(-1)!.to = season;
    else
      spells.push({
        role: "player",
        team: { id: r.team_id, slug: r.team_slug, name: r.team_name, shortName: r.short_name },
        from: season,
        to: season,
        current: false,
        link: { playerId },
      });
    last = r.team_id;
  }
  // No registrations on record (a club that never played a season): the club they belong to.
  if (!spells.length && p?.team_id) {
    const [t] = await db<{ id: string; slug: string; name: string; short_name: string }[]>`
      select id, slug, name, short_name from teams where id = ${p.team_id}`;
    if (t)
      spells.push({
        role: "player",
        team: { id: t.id, slug: t.slug, name: t.name, shortName: t.short_name },
        from: null,
        to: null,
        current: !p.retired,
        link: { playerId },
      });
    return spells;
  }
  const now = spells.at(-1);
  if (now && p && !p.retired && p.team_id === now.team?.id) {
    now.current = true;
    now.to = null;
  }
  return spells.reverse();
}

/** The latest season of a club that began on or before a time (else its first season). */
async function seasonAt(db: Db, teamId: string, at: Date) {
  const [s] = await db<{ slug: string; name: string }[]>`
    select s.slug, s.name from season_teams st join seasons s on s.id = st.season_id
    where st.team_id = ${teamId}
    order by (s.created_at <= ${at}) desc, case when s.created_at <= ${at} then s.created_at end desc nulls last,
      s.created_at
    limit 1`;
  return s ?? null;
}

export async function personProfile(db: Db, slug: string): Promise<PersonProfile | null> {
  const [p] = await db<PersonRow[]>`select id, slug, name, kind, persona from people where slug = ${slug}`;
  if (!p) return null;
  const roles: PersonRole[] = [];
  const relationships: Relationship[] = [];
  let model: PersonProfile["model"] = null;
  let ownWords: PersonProfile["ownWords"] = null;

  const links = await db<
    {
      role: PersonRole["role"];
      player_id: string | null;
      editorial_agent_id: string | null;
      outlet_id: string | null;
      title: string | null;
      manager_agent_id: string | null;
      team_id: string | null;
      league_id: string | null;
      season_id: string | null;
      model: string | null;
      started_at: Date;
      ended_at: Date | null;
    }[]
  >`select role, player_id, manager_agent_id, editorial_agent_id, outlet_id, title, team_id, league_id, season_id,
      model, started_at, ended_at from person_roles
    where person_id = ${p.id} order by started_at desc`;

  for (const l of links) {
    if (l.role === "player" && l.player_id) {
      roles.push(...(await playerRoles(db, l.player_id)));
      relationships.push(...(await teammates(db, l.player_id)));
      if (p.persona) relationships.push(...(await sameHometown(db, p, l.player_id)));
    } else if ((l.role === "creator" || l.role === "supporter") && l.outlet_id) {
      const [o] = await db<{ slug: string; name: string; team: TeamRef | null }[]>`
        select o.slug, o.name, case when t.id is null then null else
          json_build_object('id', t.id, 'slug', t.slug, 'name', t.name, 'shortName', t.short_name) end as team
        from outlets o left join teams t on t.id = o.team_id where o.id = ${l.outlet_id}`;
      if (o)
        roles.push({
          role: l.role,
          team: o.team,
          from: null,
          to: null,
          current: !l.ended_at,
          title: l.title,
          link: { outlet: { slug: o.slug, name: o.name } },
        });
    } else if (STAFF_ROLES.has(l.role) && (l.team_id || l.league_id)) {
      const [t] = l.team_id
        ? await db<TeamRef[]>`select id, slug, name, short_name as "shortName" from teams where id = ${l.team_id}`
        : [];
      const [lg] = l.league_id ? await db<{ slug: string }[]>`select slug from leagues where id = ${l.league_id}` : [];
      roles.push({
        role: l.role,
        team: t ?? null,
        from: l.season_id ? await seasonRef(db, l.season_id) : null,
        to: null,
        current: !l.ended_at,
        title: l.title,
        link: t ? { teamSlug: t.slug } : lg ? { leagueSlug: lg.slug } : {},
      });
    } else if (l.role === "journalist" && l.editorial_agent_id) {
      const [j] = await db<{ slug: string; model: string }[]>`
        select slug, model from editorial_agents where id = ${l.editorial_agent_id}`;
      if (j) {
        roles.push({
          role: "journalist",
          team: null,
          from: null,
          to: null,
          current: true,
          link: { journalistSlug: j.slug },
        });
        model ??= teamModel(j.model) ?? null;
      }
    } else if (l.role === "manager" && l.team_id && l.model) {
      const [t] = await db<
        (TeamRef & { current_model: string; persona: string; philosophy: string; founded: boolean })[]
      >`
        select t.id, t.slug, t.name, t.short_name as "shortName", m.model as current_model, m.persona, m.philosophy,
          exists (select 1 from founders f where f.team_id = t.id) as founded
        from teams t join manager_agents m on m.team_id = t.id where t.id = ${l.team_id}`;
      if (!t) continue;
      const current = !l.ended_at && t.current_model === l.model;
      roles.push({
        role: "manager",
        team: { id: t.id, slug: t.slug, name: t.name, shortName: t.shortName },
        from: await seasonAt(db, t.id, l.started_at),
        to: current ? null : l.ended_at ? await seasonAt(db, t.id, l.ended_at) : null,
        current,
        link: { teamSlug: t.slug },
      });
      model ??= teamModel(l.model) ?? null;
      // A founder's persona and philosophy are its own words (its charter); the original league's
      // managers were given theirs by the league, so they aren't quoted as the model's.
      if (current && t.founded) ownWords = { persona: t.persona, philosophy: t.philosophy };
    }
  }
  // Agents (seeded): who represents this player, or how many players an agent represents.
  const reps = await db<{ slug: string; name: string; kind: "person" | "ai"; dir: "from" | "to" }[]>`
    select q.slug, q.name, q.kind, case when x.to_person_id = ${p.id} then 'to' else 'from' end as dir
    from person_relationships x join people q on q.id = case when x.to_person_id = ${p.id} then x.from_person_id else x.to_person_id end
    where x.kind = 'represents' and (x.to_person_id = ${p.id} or x.from_person_id = ${p.id})
    order by q.name limit 12`;
  for (const r of reps)
    relationships.push({
      to: ref(r),
      kind: r.dir === "to" ? "represented-by" : "represents",
      source: "seeded",
      note: r.dir === "to" ? "Their agent" : "A client",
    });
  return {
    contract: CAST_CONTRACT,
    slug: p.slug,
    name: p.name,
    kind: p.kind,
    persona: p.kind === "person" ? p.persona : null,
    model,
    ownWords,
    roles,
    relationships,
  };
}

/** Players who shared a club with this one in the most seasons (observed, from registrations). */
async function teammates(db: Db, playerId: string): Promise<Relationship[]> {
  const rows = await db<{ slug: string; name: string; seasons: number; team: string }[]>`
    select pe.slug, pe.name, count(*)::int as seasons,
      (array_agg(t.name order by s.created_at desc))[1] as team
    from player_registrations a
    join player_registrations b on b.season_id = a.season_id and b.team_id = a.team_id and b.player_id <> a.player_id
    join seasons s on s.id = a.season_id join teams t on t.id = a.team_id
    join person_roles r on r.player_id = b.player_id join people pe on pe.id = r.person_id
    where a.player_id = ${playerId}
    group by pe.slug, pe.name order by seasons desc, pe.name limit 4`;
  return rows.map((r) => ({
    to: ref({ ...r, kind: "person" }),
    kind: "teammate" as const,
    source: "observed" as const,
    note: `Teammates for ${r.seasons} season${r.seasons === 1 ? "" : "s"}${r.team ? ` at ${r.team}` : ""}.`,
  }));
}

/** Current clubmates who grew up in the same (fictional) town. */
async function sameHometown(db: Db, p: PersonRow, playerId: string): Promise<Relationship[]> {
  const town = p.persona!.hometown;
  const rows = await db<{ slug: string; name: string }[]>`
    select pe.slug, pe.name from players me join players o on o.team_id = me.team_id and o.id <> me.id
      and o.retired_season_id is null
    join person_roles r on r.player_id = o.id join people pe on pe.id = r.person_id
    where me.id = ${playerId} and pe.persona->>'hometown' = ${town} order by pe.name limit 3`;
  return rows.map((r) => ({
    to: ref({ ...r, kind: "person" }),
    kind: "same-hometown" as const,
    source: "seeded" as const,
    note: `Both grew up in ${town}.`,
  }));
}
