-- insolvency/2's manager tools (#97).
--
-- Secured borrowing chosen by a club's manager in a market window's free-agency decision: exactly once
-- per club per window (request_key), with the manager's stated reason and run.
alter table club_loans add column request_key text unique;
alter table club_loans add column reason text;
alter table club_loans add column run_id uuid references agent_runs(id) on delete set null;

-- A manager's standing sealed-bid instruction for the lender's forced auctions, lodged in a market
-- window and applying to every auction until the club's next mandate. Auctions run inside the lender's
-- pre-round check, so bids are lodged in advance: no auction waits on a model.
create table auction_mandates (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  season_id uuid not null references seasons(id) on delete cascade,
  window_id uuid not null references market_windows(id) on delete cascade,
  -- Highest bid as a share of the player's guide fee; 0 means "don't bid".
  max_share numeric not null check (max_share >= 0 and max_share <= 1),
  -- Most the club will spend at auctions under this mandate, in total.
  budget bigint not null check (budget >= 0),
  -- Positions it bids for; empty means any.
  positions text[] not null default '{}',
  reason text not null,
  run_id uuid references agent_runs(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (window_id, team_id)
);
create index auction_mandates_team_idx on auction_mandates(team_id, created_at desc);
