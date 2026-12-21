/** The league's voices (outlets) as the story engine and club news see them. */
import type { Db } from "@autosoccer/db";
import { loreLines } from "./lore.ts";
import type { WriteContext } from "./model-writer.ts";

export interface Outlet {
  id: string;
  name: string;
  kind: string;
  team_id: string | null;
  host: string | null;
  stance: string;
}

export async function outletsFor(db: Db, seasonId: string): Promise<Outlet[]> {
  return db<Outlet[]>`
    select o.id, o.name, o.kind, o.team_id, o.profile->>'stance' as stance,
      (select r.person_id from person_roles r where r.outlet_id = o.id and r.ended_at is null
        order by case r.title when 'host' then 0 when 'chair' then 0 when 'editor' then 0 else 1 end limit 1) as host
    from outlets o where o.league_id = (select league_id from seasons where id = ${seasonId})
    order by o.kind, o.name`;
}

/** An outlet's brief, its host's voice, its latest posts and the clubs' fan lore, for the model writer. */
export async function voiceOf(db: Db, o: Outlet, teamIds: string[] = []) {
  const [p] = await db<{ profile: WriteContext["profile"] }[]>`select profile from outlets where id = ${o.id}`;
  const [h] = o.host
    ? await db<
        {
          name: string;
          persona: { voiceNote?: string; communicationStyle?: string; personality?: { temperament?: number } } | null;
        }[]
      >`
        select name, persona from people where id = ${o.host}`
    : [];
  const recent = await db<{ title: string; body: string }[]>`
    select title, body from posts where outlet_id = ${o.id} and withdrawn_at is null order by published_at desc limit 5`;
  return {
    profile: p?.profile ?? null,
    host: h
      ? {
          name: h.name,
          voiceNote: h.persona?.voiceNote ?? null,
          style: h.persona?.communicationStyle ?? null,
          temperament: h.persona?.personality?.temperament ?? null,
        }
      : null,
    recent: [...recent],
    lore: await loreLines(db, [...new Set(teamIds)]),
  };
}

/** The patient group is the one whose stance talks about the long view. */
export const patient = (o: Outlet) => o.kind === "supporter-group" && /patience|long/i.test(o.stance);
