-- story/1 model writer (#204): the voices' posts are written by a model, metered against a season
-- account of their own ('stories'), granted the same budget as one club (budget_per_team_micro_usd).
alter table compute_transactions drop constraint compute_transactions_pool_check;
alter table compute_transactions add constraint compute_transactions_pool_check
  check (pool in ('team', 'editorial', 'stories'));
create unique index compute_stories_grant_once on compute_transactions (season_id)
  where pool = 'stories' and kind = 'grant';

alter table agent_runs drop constraint agent_runs_agent_kind_check;
alter table agent_runs add constraint agent_runs_agent_kind_check
  check (agent_kind in ('manager', 'editorial', 'story'));
alter table agent_runs drop constraint agent_runs_purpose_check;
alter table agent_runs add constraint agent_runs_purpose_check
  check (purpose in ('pre_match', 'post_match', 'article', 'transfer', 'post', 'speech'));
