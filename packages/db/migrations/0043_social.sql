-- social/1 (#204): what the league's voices publish, and what they remember. A post is never edited:
-- a correction or a changed mind is a new post that revisits it (revisits_post_id), and the trigger
-- below refuses changes to what a published post says. Only its prediction's outcome (settled from
-- the record) and its story link may change.
create table posts (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  outlet_id uuid not null references outlets(id) on delete cascade,
  -- null: an anonymous account, or a group statement signed by nobody.
  author_person_id uuid references people(id) on delete set null,
  format text not null check (format in ('reaction', 'statement', 'watchalong', 'podcast-excerpt', 'analysis',
    'transfer-talk', 'rumour', 'satire', 'revisit')),
  label text not null check (label in ('opinion', 'prediction', 'rumour', 'satire', 'analysis', 'statement')),
  title text not null,
  body text not null,
  citations jsonb not null default '[]',
  prediction jsonb,
  revisits_post_id uuid references posts(id) on delete restrict,
  fixture_ids uuid[] not null default '{}',
  story_id uuid,
  -- The latest moment the speaker's knowledge reached: only facts from before it may be used.
  knowledge_as_of timestamptz not null,
  published_at timestamptz not null default now(),
  -- { kind: offline|model, model, provider, attempts, rejected } (always disclosed).
  writer jsonb not null,
  cost_micro_usd bigint not null default 0,
  -- One post per trigger and speaker: a retried job publishes nothing twice.
  dedupe_key text not null unique,
  created_at timestamptz not null default now(),
  check (knowledge_as_of <= published_at),
  check ((format = 'revisit') = (revisits_post_id is not null))
);
create index posts_outlet_idx on posts(outlet_id, published_at desc);
create index posts_author_idx on posts(author_person_id, published_at desc);
create index posts_published_idx on posts(published_at desc);
create index posts_fixtures_idx on posts using gin (fixture_ids);

create function posts_immutable() returns trigger language plpgsql as $$
begin
  if new.slug <> old.slug or new.outlet_id <> old.outlet_id
    or new.author_person_id is distinct from old.author_person_id or new.format <> old.format
    or new.label <> old.label or new.title <> old.title or new.body <> old.body
    or new.citations <> old.citations or new.revisits_post_id is distinct from old.revisits_post_id
    or new.published_at <> old.published_at or new.knowledge_as_of <> old.knowledge_as_of
    or (new.prediction is null) <> (old.prediction is null)
    or (old.prediction is not null and (new.prediction - 'outcome' - 'resolvedAt') <> (old.prediction - 'outcome' - 'resolvedAt'))
  then
    raise exception 'a published post is never edited: publish a revisit instead';
  end if;
  return new;
end $$;
create trigger posts_immutable before update on posts for each row execute function posts_immutable();

-- Where a voice stands on a player, club or manager. A changed mind closes the old row (valid_to)
-- and opens a new one, so the history of opinions is kept.
create table beliefs (
  id uuid primary key default gen_random_uuid(),
  outlet_id uuid not null references outlets(id) on delete cascade,
  subject_kind text not null check (subject_kind in ('player', 'team', 'manager')),
  subject_id uuid not null,
  stance int not null check (stance between -2 and 2),
  since_post_id uuid references posts(id) on delete set null,
  valid_from timestamptz not null default now(),
  valid_to timestamptz,
  created_at timestamptz not null default now()
);
create unique index beliefs_open_idx on beliefs(outlet_id, subject_kind, subject_id) where valid_to is null;
