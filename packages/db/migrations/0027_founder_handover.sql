-- A founder can hand its club to another model (the operator's choice, e.g. a model too costly to run a
-- club). The club, its squad, finances, records and founding charter stay: the charter still names who
-- founded it. The old founder is `handed_over` (no club); the new one is `founded`, with the club and a
-- link to the founder it took over from.
alter table founders drop constraint founders_status_check;
alter table founders add constraint founders_status_check
  check (status in ('invited', 'proposed', 'founded', 'awaiting', 'withdrawn', 'handed_over'));
alter table founders add column took_over_from uuid unique references founders(id);
alter table founders add column handed_over_at timestamptz;
alter table founders add column handover_reason text;
alter table founders add constraint founders_handover_check
  check ((status = 'handed_over') = (handed_over_at is not null));
