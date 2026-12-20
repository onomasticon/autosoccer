-- crest-refresh/1: a founded club's manager may adopt a motif crest from the brand/2 catalogue (#109)
-- once, from a season on. The new crest is a dated identity (reason 'crest'), so seasons before it
-- keep the crest the club played under.
alter table team_identities drop constraint team_identities_reason_check;
alter table team_identities add constraint team_identities_reason_check
  check (reason in ('founding', 'takeover', 'rebrand', 'crest'));

-- Each club's one answer: a new crest or keeping the one it has, with its reason and cost.
create table crest_refreshes (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null unique references teams(id) on delete cascade,
  season_id uuid not null references seasons(id) on delete cascade,
  model text not null,
  provider text not null,
  kept boolean not null,
  crest_before jsonb not null,
  crest_after jsonb not null,
  why text not null,
  attempts int not null,
  rejected jsonb not null default '[]',
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost_micro_usd bigint not null default 0,
  created_at timestamptz not null default now()
);
