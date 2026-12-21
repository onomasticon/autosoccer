-- Manager opportunities (#197): a season strategy per club when the preseason opens, and an optional
-- daily management call that may leave a note or do nothing. Both are one bounded call, metered
-- against the club's season compute budget; a missed, failed or unaffordable call does nothing.
alter table agent_runs drop constraint agent_runs_purpose_check;
alter table agent_runs add constraint agent_runs_purpose_check
  check (purpose in ('pre_match', 'post_match', 'article', 'transfer', 'post', 'speech', 'show',
    'season_strategy', 'management'));

-- The manager's own plan for the season (AI-written, not part of the record), shown on the club page.
create table manager_strategies (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references seasons(id) on delete cascade,
  team_id uuid not null references teams(id) on delete cascade,
  manager_id uuid not null references manager_agents(id) on delete cascade,
  run_id uuid not null references agent_runs(id),
  model text not null,
  headline text not null check (length(headline) between 1 and 120),
  plan text not null check (length(plan) between 1 and 1200),
  priorities jsonb not null default '[]',
  created_at timestamptz not null default now(),
  unique (season_id, team_id)
);
