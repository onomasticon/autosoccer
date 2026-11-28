-- founding/2: the league curates club identities. A charter that passes the automatic checks is a
-- proposal until the operator approves it; a rejected one goes back to its founder with the reason.
-- Before a league's first season exists, the operator can also send a founded club back to choose
-- again (its charter, team and manager are removed; the submissions stay on record).
alter table founders drop constraint founders_status_check;
alter table founders add constraint founders_status_check
  check (status in ('invited', 'proposed', 'founded', 'awaiting'));

alter table founding_submissions add column review text check (review in ('pending', 'approved', 'rejected'));
alter table founding_submissions add column reviewed_at timestamptz;
-- One open proposal per founder.
create unique index founding_submissions_pending_idx on founding_submissions (founder_id) where review = 'pending';

-- Charters stay immutable, except that a re-founding (operator, draft league only) may remove one.
create or replace function club_charters_immutable() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and current_setting('autosoccer.refound', true) = 'on'
     and exists (select 1 from leagues l where l.id = old.league_id and l.status = 'draft' and l.inaugural_season_id is null) then
    return old;
  end if;
  raise exception 'a founding charter is immutable' using errcode = '23514';
end $$;
