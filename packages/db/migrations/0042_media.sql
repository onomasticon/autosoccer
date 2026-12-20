-- media/1 (#204): independent media and supporter culture. Outlets (a fan channel, a supporter
-- group's account, a podcast, an anonymous gossip account, the league's newsroom) are separate from
-- the people who host or belong to them, so a person can move between outlets and an account can
-- outlive its hosts. Seeded by media sync (modules/cast/media.ts), idempotent per seed.
create table outlets (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  kind text not null check (kind in ('newsroom', 'fan-channel', 'supporter-group', 'watchalong', 'podcast',
    'tactics', 'finance', 'transfer-insider', 'gossip', 'satire')),
  -- A club's own outlets (fan channel, supporter groups); null for league-wide ones.
  team_id uuid references teams(id) on delete cascade,
  league_id uuid references leagues(id) on delete cascade,
  -- media/1 profile: format, tagline, expertise, sources, motive, stance (see contracts/media.ts).
  profile jsonb not null,
  -- Audience and standing. Seeded; later only changed by recorded, bounded effects.
  reach int not null check (reach >= 0),
  credibility int not null check (credibility between 0 and 100),
  -- No public members (an anonymous account).
  anonymous boolean not null default false,
  seed text not null unique,
  created_at timestamptz not null default now()
);
create index outlets_team_idx on outlets(team_id);

alter table person_roles drop constraint person_roles_role_check;
alter table person_roles add constraint person_roles_role_check
  check (role in ('player', 'manager', 'journalist', 'creator', 'supporter'));
alter table person_roles add column outlet_id uuid references outlets(id) on delete cascade;
-- creator: hosts an outlet; supporter: a member of a supporter group. Title within it, e.g. host.
alter table person_roles add column title text;
alter table person_roles add constraint person_roles_outlet_check
  check ((role in ('creator', 'supporter')) = (outlet_id is not null));
create unique index person_roles_outlet_idx on person_roles(person_id, outlet_id) where outlet_id is not null;
