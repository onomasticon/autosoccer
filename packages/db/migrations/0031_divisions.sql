-- Divisions within a season (league/divisions.ts): a club plays only the clubs of its own division,
-- and each division has its own table. Null: the season isn't divided (every season before this).
alter table season_teams add column division smallint check (division between 1 and 9);
