-- story/1 (#204): stories that develop over matchdays. Events are read from the official record
-- after each round (story_events, one per dedupe key); a story groups related events and posts into
-- a timeline with a status; story_rounds marks a round as processed so a retried tick changes nothing.
create table story_events (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('left-out', 'returned', 'stayed-out')),
  season_id uuid not null references seasons(id) on delete cascade,
  round int not null,
  fixture_id uuid not null references fixtures(id) on delete cascade,
  team_id uuid not null references teams(id) on delete cascade,
  player_id uuid references players(id) on delete cascade,
  -- What the record shows (e.g. goals before the round, the result, a goal on return) and the fact ids.
  detail jsonb not null,
  dedupe_key text not null unique,
  created_at timestamptz not null default now()
);
create index story_events_season_idx on story_events(season_id, round);

create table stories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  kind text not null check (kind in ('selection')),
  season_id uuid not null references seasons(id) on delete cascade,
  team_id uuid not null references teams(id) on delete cascade,
  player_id uuid references players(id) on delete cascade,
  title text not null,
  status text not null check (status in ('open', 'developing', 'resolved', 'fizzled')),
  opened_round int not null,
  last_round int not null,
  resolution text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index stories_open_idx on stories(team_id, player_id) where status in ('open', 'developing');

create table story_links (
  story_id uuid not null references stories(id) on delete cascade,
  event_id uuid not null references story_events(id) on delete cascade,
  primary key (story_id, event_id)
);

alter table posts add constraint posts_story_fk foreign key (story_id) references stories(id) on delete set null;

create table story_rounds (
  season_id uuid not null references seasons(id) on delete cascade,
  round int not null,
  summary jsonb not null,
  processed_at timestamptz not null default now(),
  primary key (season_id, round)
);
