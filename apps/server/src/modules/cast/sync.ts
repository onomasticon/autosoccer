/**
 * Cast sync (cast/1, #204): gives every player and AI manager a person, and keeps roles in step with
 * the records. Idempotent and only additive (apart from closing a manager's role at a handover and
 * following a manager's chosen name), so it runs on every scheduler tick, and as a backfill
 * (`bun run cast sync`), with the same result however often it runs.
 *
 * - A player becomes a person with a fictional background seeded from their id (persona.ts).
 * - An AI manager is one person per model and club: a handover ends the old model's role and starts
 *   a new person for the model taking over, so each model's record stays its own. AI managers get no
 *   invented background.
 */
import type { Db } from "@autosoccer/db";
import { teamModel } from "../models/display.ts";
import { personaFor, personSlug } from "./persona.ts";

export interface SyncResult {
  players: number;
  managers: number;
  ended: number;
  renamed: number;
}

const modelName = (model: string) => teamModel(model)?.name ?? model;

export async function syncCast(db: Db): Promise<SyncResult> {
  const out: SyncResult = { players: 0, managers: 0, ended: 0, renamed: 0 };

  const players = await db<{ id: string; name: string }[]>`
    select p.id, p.name from players p
    where not exists (select 1 from person_roles r where r.player_id = p.id) order by p.created_at, p.id`;
  for (const p of players) {
    const seed = `player:${p.id}`;
    await db.begin(async (tx) => {
      const t = tx as unknown as Db;
      const [person] = await t<{ id: string }[]>`
        insert into people (slug, name, kind, persona, seed)
        values (${personSlug(p.name, seed)}, ${p.name}, 'person', ${t.json(personaFor(seed) as never)}, ${seed})
        on conflict (seed) do update set name = people.name returning id`;
      const done = await t`insert into person_roles (person_id, role, player_id)
        values (${person!.id}, 'player', ${p.id}) on conflict do nothing returning id`;
      if (done.length) out.players++;
    });
  }

  // Each club's models in order: founders (the founding model, then any that took over), else the
  // manager's current model (the original league's clubs).
  const stints = await db<
    { agent_id: string; team_id: string; model: string; started_at: Date; ended_at: Date | null }[]
  >`
    -- A handover clears the old founder's club and links the new one to it (took_over_from).
    with recursive chain as (
      select f.id, f.model, f.created_at, f.handed_over_at, f.took_over_from, f.team_id as team
      from founders f where f.team_id is not null and f.status = 'founded'
      union all
      select p.id, p.model, p.created_at, p.handed_over_at, p.took_over_from, c.team
      from founders p join chain c on c.took_over_from = p.id
    )
    select m.id as agent_id, c.team as team_id, c.model, c.created_at as started_at, c.handed_over_at as ended_at
    from chain c join manager_agents m on m.team_id = c.team
    union all
    select m.id, m.team_id, m.model, m.created_at, null from manager_agents m
    where not exists (select 1 from founders f where f.team_id = m.team_id and f.status = 'founded')
    order by 4`;
  for (const s of stints) {
    const seed = `manager:${s.agent_id}:${s.model}`;
    await db.begin(async (tx) => {
      const t = tx as unknown as Db;
      const [existing] = await t<{ id: string; ended_at: Date | null }[]>`
        select id, ended_at from person_roles where manager_agent_id = ${s.agent_id} and model = ${s.model}`;
      if (existing) {
        if (!existing.ended_at && s.ended_at) {
          await t`update person_roles set ended_at = ${s.ended_at} where id = ${existing.id}`;
          out.ended++;
        }
        return;
      }
      const name = modelName(s.model);
      const [person] = await t<{ id: string }[]>`
        insert into people (slug, name, kind, persona, seed)
        values (${personSlug(name, seed)}, ${name}, 'ai', null, ${seed})
        on conflict (seed) do update set name = people.name returning id`;
      await t`insert into person_roles (person_id, role, manager_agent_id, team_id, model, started_at, ended_at)
        values (${person!.id}, 'manager', ${s.agent_id}, ${s.team_id}, ${s.model}, ${s.started_at}, ${s.ended_at})
        on conflict do nothing`;
      out.managers++;
    });
  }

  // A current AI manager goes by the name its model chose (manager-name/1), else its model's name.
  const renamed = await db`
    update people p set name = m.name
    from person_roles r join manager_agents m on m.id = r.manager_agent_id
    where r.person_id = p.id and r.ended_at is null and r.model = m.model and m.name_choice is not null
      and p.name <> m.name
    returning p.id`;
  out.renamed = renamed.length;
  return out;
}
