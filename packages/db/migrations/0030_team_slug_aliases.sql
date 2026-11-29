-- A club's former slugs (league/rebrand.ts): old links and follows redirect to the club's current slug.
create table team_slug_aliases (
  slug text primary key,
  team_id uuid not null references teams(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index team_slug_aliases_team_idx on team_slug_aliases(team_id);
