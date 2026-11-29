-- An operator rebrand (league/rebrand.ts): a club takes a new name from a season on, keeping its id,
-- slug, squad, records and honours, like a takeover's rebrand but without one. The old name stays on
-- the seasons it was used in.
alter table team_identities drop constraint team_identities_reason_check;
alter table team_identities add constraint team_identities_reason_check
  check (reason in ('founding', 'takeover', 'rebrand'));
