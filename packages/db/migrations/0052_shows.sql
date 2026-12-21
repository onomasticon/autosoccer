-- show/1 (#205): round shows. One edition per league, season, round, programme and version; a
-- correction is a new version that supersedes the old one. The rundown is the timed programme
-- (chapters and cues); cost is what writing and speech spent (the shows ledger account).
create table show_editions (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  league_id uuid not null references leagues(id) on delete cascade,
  season_id uuid not null references seasons(id) on delete cascade,
  round int not null check (round > 0),
  programme text not null check (programme in ('rewind', 'after-the-whistle')),
  version int not null default 1 check (version > 0),
  status text not null default 'preparing' check (status in ('preparing', 'published', 'failed', 'superseded')),
  title text not null,
  -- Nothing after this moment is known to the episode.
  cutoff timestamptz not null,
  rundown jsonb,
  duration_sec real,
  voiced boolean not null default false,
  cost_micro_usd bigint not null default 0,
  error text,
  attempts int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  unique (league_id, season_id, round, programme, version),
  check ((status = 'published') = (published_at is not null) or status = 'superseded')
);
create index show_editions_latest_idx on show_editions(league_id, programme, published_at desc);

-- Speech and writing for the shows are metered on their own account; agent runs of kind 'show'.
alter table compute_transactions drop constraint compute_transactions_pool_check;
alter table compute_transactions add constraint compute_transactions_pool_check
  check (pool in ('team', 'editorial', 'stories', 'shows'));
create unique index compute_shows_grant_once on compute_transactions(season_id) where pool = 'shows' and kind = 'grant';
alter table agent_runs drop constraint agent_runs_agent_kind_check;
alter table agent_runs add constraint agent_runs_agent_kind_check
  check (agent_kind in ('manager', 'editorial', 'story', 'show'));
alter table agent_runs drop constraint agent_runs_purpose_check;
alter table agent_runs add constraint agent_runs_purpose_check
  check (purpose in ('pre_match', 'post_match', 'article', 'transfer', 'post', 'speech', 'show'));
