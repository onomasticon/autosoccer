-- consequences/1 (#204): a player's renewal terms, from their loyalty and the supporters' mood.
alter table consequences drop constraint consequences_kind_check;
alter table consequences add constraint consequences_kind_check
  check (kind in ('credibility', 'reach', 'sentiment', 'renewal'));
alter table consequences drop constraint consequences_subject_kind_check;
alter table consequences add constraint consequences_subject_kind_check
  check (subject_kind in ('outlet', 'team', 'player'));
