-- consequences/1 (#204): what verified events change, bounded and logged. Only official records
-- move anything (a settled prediction, a result), never a post reacting to a post, so nothing
-- amplifies itself; each effect is logged once per cause, so a retry never rerolls it.
create table consequences (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('credibility', 'reach', 'sentiment')),
  subject_kind text not null check (subject_kind in ('outlet', 'team')),
  subject_id uuid not null,
  season_id uuid references seasons(id) on delete cascade,
  -- What caused it: prediction:<post id> or result:<match id>.
  cause text not null,
  before numeric not null,
  after numeric not null,
  inputs jsonb not null,
  created_at timestamptz not null default now(),
  unique (kind, subject_id, cause)
);
create index consequences_subject_idx on consequences(subject_id, created_at desc);

-- How a club's supporters feel this season, -100 (furious) to 100 (delighted), from its results.
create table club_sentiment (
  team_id uuid not null references teams(id) on delete cascade,
  season_id uuid not null references seasons(id) on delete cascade,
  value int not null check (value between -100 and 100),
  updated_at timestamptz not null default now(),
  primary key (team_id, season_id)
);
