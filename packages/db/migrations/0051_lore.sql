-- lore/1 (#204): fan lore that lasts. A cult hero (a player the supporters adopt, with the nickname
-- they give them) or a running joke (a recorded run a satire voice keeps coming back to). Each rests
-- on a statement from the record (basis) and names the voice that started it. Later posts reuse it.
create table lore (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references leagues(id) on delete cascade,
  season_id uuid not null references seasons(id) on delete cascade,
  kind text not null check (kind in ('cult-hero', 'running-joke')),
  subject_kind text not null check (subject_kind in ('player', 'team')),
  subject_id uuid not null,
  team_id uuid not null references teams(id) on delete cascade,
  -- The nickname (cult hero) or the joke's name (running joke).
  title text not null,
  -- The record it rests on, as a plain statement, and what kind of run (running jokes).
  basis text not null,
  run text check (run in ('draws', 'goalless')),
  run_length int,
  outlet_id uuid references outlets(id) on delete set null,
  started_round int not null,
  last_round int not null,
  status text not null default 'active' check (status in ('active', 'ended')),
  ended_round int,
  dedupe_key text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'ended') = (ended_round is not null))
);
create index lore_team_idx on lore(team_id, status);
create index lore_subject_idx on lore(subject_id) where status = 'active';
