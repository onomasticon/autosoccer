-- cast/1 (#204): a stable identity for every person, the roles they hold over time and the
-- relationships between them. Filled and kept up to date by cast sync (modules/cast/sync.ts), which
-- is idempotent: it only adds what's missing, so a retried or repeated run changes nothing.
create table people (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  -- person: a fictional person (a player); ai: an AI manager (one per model and club).
  kind text not null check (kind in ('person', 'ai')),
  -- Fictional background (persona/1), generated once from `seed`; null for AI managers.
  persona jsonb,
  seed text not null unique,
  created_at timestamptz not null default now()
);

create table person_roles (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references people(id) on delete cascade,
  role text not null check (role in ('player', 'manager', 'journalist')),
  player_id uuid references players(id) on delete cascade,
  manager_agent_id uuid references manager_agents(id) on delete cascade,
  editorial_agent_id uuid references editorial_agents(id) on delete cascade,
  team_id uuid references teams(id) on delete cascade,
  -- The model behind an AI manager's role (a handover starts a new person and role).
  model text,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  check ((role = 'player') = (player_id is not null)),
  check ((role = 'manager') = (manager_agent_id is not null and model is not null)),
  check ((role = 'journalist') = (editorial_agent_id is not null))
);
create unique index person_roles_player_idx on person_roles(player_id) where player_id is not null;
create unique index person_roles_manager_idx on person_roles(manager_agent_id, model) where manager_agent_id is not null;
create unique index person_roles_journalist_idx on person_roles(editorial_agent_id) where editorial_agent_id is not null;
create index person_roles_person_idx on person_roles(person_id);

-- Directional, dated relationships. seeded: fictional background; observed: from records.
create table person_relationships (
  id uuid primary key default gen_random_uuid(),
  from_person_id uuid not null references people(id) on delete cascade,
  to_person_id uuid not null references people(id) on delete cascade,
  kind text not null,
  source text not null check (source in ('seeded', 'observed')),
  note text not null default '',
  since_season_id uuid references seasons(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (from_person_id, to_person_id, kind),
  check (from_person_id <> to_person_id)
);
