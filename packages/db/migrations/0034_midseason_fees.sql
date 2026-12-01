-- A midseason fee window (transfers/window.ts): transfer/2 seasons get a second fee window once the
-- first half has been played, alongside the midseason market window. A season now has up to one
-- transfer window of each kind; a deal in the midseason window moves the player's registration from
-- the window's effective round (registration_moves, via 'transfer'), so each club pays and fields him
-- for its own rounds.
alter table transfer_windows add column kind text not null default 'preseason'
  check (kind in ('preseason', 'midseason'));
-- The first round the window's deals count for: 1 before the season, the second half's first round midseason.
alter table transfer_windows add column effective_round int not null default 1 check (effective_round >= 1);
alter table transfer_windows drop constraint if exists transfer_windows_season_id_key;
alter table transfer_windows add constraint transfer_windows_season_kind_key unique (season_id, kind);
