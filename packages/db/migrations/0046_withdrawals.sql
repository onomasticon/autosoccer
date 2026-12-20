-- story/1 withdrawals (#204): a post the system generated from a misread of the record is withdrawn,
-- never edited or deleted. The original stays readable at its address with the reason; it leaves
-- the feed, archives and timelines. A voice changing its mind is still a revisit, not a withdrawal.
alter table posts add column withdrawn_at timestamptz;
alter table posts add column withdrawn_reason text;
alter table posts add constraint posts_withdrawn_check check ((withdrawn_at is null) = (withdrawn_reason is null));

alter table stories drop constraint stories_status_check;
alter table stories add constraint stories_status_check
  check (status in ('open', 'developing', 'resolved', 'fizzled', 'withdrawn'));
