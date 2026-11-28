-- A founder the operator has withdrawn (e.g. a model that never produced a valid charter, replaced by
-- the reserve so the league keeps an even number of clubs). Its submissions stay on record.
alter table founders drop constraint founders_status_check;
alter table founders add constraint founders_status_check
  check (status in ('invited', 'proposed', 'founded', 'awaiting', 'withdrawn'));
