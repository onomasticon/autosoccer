-- pause/1 (#99): an operator can pause a season between kickoffs and resume it later. While paused,
-- nothing new kicks off and the season's market windows stand still; matches already under way finish.
-- Resuming moves every unplayed fixture and every open market window later by the time it was paused,
-- so the timetable keeps its shape: waves, gaps and each manager's full decision time.
alter table seasons add column paused_at timestamptz;
alter table seasons add column paused_reason text;

-- Every pause, kept: when, why, and how far resuming moved the timetable.
create table season_pauses (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references seasons(id) on delete cascade,
  rule text not null,
  reason text not null,
  paused_at timestamptz not null,
  resumed_at timestamptz,
  shift_seconds bigint check (shift_seconds >= 0),
  check ((resumed_at is null) = (shift_seconds is null))
);
create unique index season_pauses_one_open_idx on season_pauses(season_id) where resumed_at is null;
