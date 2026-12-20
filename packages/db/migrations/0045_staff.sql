-- cast/1 staff (#204): the people around a club and a league. Club staff (owner, sporting director,
-- assistant, scout, academy director) and league officials (commissioner, referee, disciplinary,
-- finance, players' representative) are fictional people seeded once; a captain is a real roster
-- player, picked from the record for one club and season; agents represent players across clubs.
-- None of them decides anything: the AI manager and the league's rules stay in charge.
alter table person_roles drop constraint person_roles_role_check;
alter table person_roles add constraint person_roles_role_check
  check (role in ('player', 'manager', 'journalist', 'creator', 'supporter',
    'owner', 'director', 'assistant', 'scout', 'academy', 'captain', 'agent', 'official'));
alter table person_roles add column league_id uuid references leagues(id) on delete cascade;
alter table person_roles add column season_id uuid references seasons(id) on delete cascade;
-- One holder of each club staff role, one captain per club and season, one league official per title.
create unique index person_roles_staff_idx on person_roles(team_id, role)
  where role in ('owner', 'director', 'assistant', 'scout', 'academy') and ended_at is null;
create unique index person_roles_captain_idx on person_roles(team_id, season_id) where role = 'captain' and ended_at is null;
create unique index person_roles_official_idx on person_roles(league_id, role, title)
  where role in ('official', 'agent');
alter table person_roles add constraint person_roles_staff_check
  check ((role in ('owner', 'director', 'assistant', 'scout', 'academy')) <= (team_id is not null)
    and (role = 'captain') <= (team_id is not null and season_id is not null)
    and (role in ('official', 'agent')) <= (league_id is not null and title is not null));
