# Leagues: lifecycle, archive and the data model (#93)

Phase 2 (#92) resets the competition, not the universe. The original league concludes and is archived. A new league of model-founded clubs starts beside it. Nothing is erased: results, articles, clubs, players, records, URLs and replays all stay.

## The model

| Thing | Scope | Notes |
| --- | --- | --- |
| **League** (`leagues`) | owns seasons | `slug`, `name`, `status`, optional `division`/`tier` labels, `is_default`, `rollover`, `rules` |
| **Season** (`seasons.league_id`) | one league, forever | slugs stay globally unique: the original keeps `season-N`, a new league uses `<league>-season-N` |
| Fixtures, matches, replays, registrations, transfer windows, compute grants, articles, the club ledger's season rows | through their season | each belongs to exactly one league |
| **Club**, player, manager, journalist | independent | a club plays in at most one league's unfinished season at a time (enforced by the database) |

A league's `division` and `tier` fields are labels only. Divisions *within* a league's season are real ([Divisions](#divisions) below): each has its own table, and clubs are promoted and relegated between them. Cups aren't implemented. The schema can hold several active leagues, and the scheduler plays the seasons of every **active** league.

### Status

```
draft ──activate──▶ active ──(final season completes / conclude)──▶ concluded ──archive──▶ archived
                                                                     ▲                         │
                                                                     └──────── unarchive ──────┘
```

- **draft**: being set up (founding, recruitment). Its seasons aren't played, aren't in the public API and never take over the homepage.
- **active**: the scheduler plays its seasons. The original league (`rollover = 'legacy'`) creates its next season with the legacy rollover. A league that came out of an inaugural phase rolls over under `rollover/1` ([rollover.md](rollover.md)). Any other league gets seasons only from explicit commands.
- **concluded**: no more seasons. The database refuses to create one. Everything stays browsable.
- **archived**: read-only. The database refuses inserts, updates and deletes on that league's seasons, season clubs, fixtures, matches, registrations, tactical revisions, club-ledger rows, manager runs and compute transactions. The inventory taken at archival can be re-verified at any time.

### The default league

Exactly one league is the default (`is_default`). It is what `/seasons`, `/seasons/current`, `/records`, the homepage and the dugout show. Changing the default league moves no records. Every season, match, replay, club and player URL resolves as before, because slugs and ids never change. `/leagues` lists every non-draft league, and `/leagues/{slug}` gives one league's roll of honour, archived leagues included.

### Isolation

- **Scheduler.** It advances only the seasons of active leagues.
- **Transfer windows.** They open only for seasons of active leagues.
- **Rollover.** Each league rolls over only while it is active, and the next season always joins that league: the legacy rollover for the original, `rollover/1` for a Phase 2 league. Neither touches the other's seasons.
- **"The previous season".** Wherever the code asks for it (news, history facts, article timing, the transfer market's records, refreshing the upcoming season), it now means the previous season **of the same league**. A new league's first season starts with no history from the original.
- **Ledgers.** The compute ledger, the editorial budget and the club ledger are keyed by season, so they are isolated by league. The club ledger's one-off opening balance belongs to the club, not to any season. New-league clubs are new clubs.
- **News.** It is enqueued for the newest two seasons of each active or concluded league. An archived league gets no new articles.

## Migration `0016_leagues` and rollback

- **The backfill.** The migration creates `The Original League` (`original`), which is active, the default and on legacy rollover. Every existing season joins it. No id, slug, result, forfeit, article body, replay pin or frozen match request changes.
- **Old code keeps working.** A rollback to a pre-league image still works. A trigger files any season inserted without a league under the default league. The extra columns and triggers don't affect old code: none of them fire while nothing is archived.
- **Rollbacks don't undo migrations** ([deploy doc](../operations/deploy-cloudflare-exe.md)). This one is backward compatible.

## Operator commands

`bun run leagues …` (`scripts/leagues.ts`). Every changing command is a **dry run** unless it gets `--confirm <league-slug>`. Each one prints its preflight checks and the changes it would make, and it exits non-zero if any check fails. Applying a command re-runs its checks while holding a table lock, so two operators can't interleave.

| Command | Checks |
| --- | --- |
| `list`, `inventory --league L` | read-only |
| `create --league L --name N [--division D --tier T]` | the slug is free and URL-safe, and no season slug collides with it |
| `final-season --league L --season S` | L is active, and S is L's newest season |
| `conclude --league L` | L is active, and has no unfinished season, open window or pending job |
| `archive --league L --backup REF` | L is concluded and isn't the default; nothing is unfinished; a backup reference is given. Records the inventory |
| `verify --league L` | the archive still matches its inventory: counts, ledger total, and a checksum over every result and replay hash |
| `unarchive --league L` | L is archived (this is the rollback) |
| `activate --league L` | L is a draft with a scheduled season of at least two clubs. Phase 2 adds viable-squad checks (#95, #96, #99) |
| `set-default --league L` | L is active or concluded |

### Applying renames from an earlier season

The Founders League's renames were first dated from Season 2, then backdated so the new names apply from Season 1 (2026-11-30).
- `bun run leagues backdate-renames --league founders --from founders-season-2 --to founders-season-1 --memo "…" [--confirm founders]` moves a season's renames to an earlier season. That season's tables, results and records then show the new names. The founding identity and the founding charter keep the names the clubs were founded under.
- `bun run leagues rebrand … --amend-latest` amends a club's latest rename wherever it applies from (for example a backdated one), so the new name applies from that season too.
- `bun run leagues rename-articles --league founders --seasons founders-season-1,founders-season-2 [--was "…" --now "…"] [--confirm founders]` swaps each club's founding name for its name now in those seasons' articles: headline, standfirst, body and cited statements. "Old (now New)" becomes "New". Withdrawn versions stay as written.
- `bun run ops rounds:rewrite --season S [--confirm]` and `bun run ops news:rewrite --topic T --season S [--confirm]` have the newsroom write articles again from their current facts. The old version is withdrawn, and its address redirects to the new one.

## Divisions

`divisions/1` (`apps/server/src/modules/league/divisions.ts`, migration 0031) splits a season into divisions, the Founders League into two of ten from its second season.
- **Who's where:** each club's division is on `season_teams.division` (1 is the top). A season before 0031, or one that was never divided, has none.
- **Fixtures:** each division plays its own double round robin, on the same rounds and calendar. A round's top-division fixtures kick off in the first wave. Clubs from different divisions never meet.
- **Tables:** a table per division, each ordered and tie-broken by the usual rules. A position is within the club's division. The API's standings list every club, by division then position, with `divisions` giving each division's name, title race, and how many go up and down.
- **Champion:** Division One's winner is the league's champion: the title, the records' champion, the champions story. A lower division's winner has won its division (`divisionWinner` in a club's history), not the title.
- **Prizes (finance/3):** paid by place across divisions, over a prize table for every club. Division Two's winner is placed after Division One's last club.
- **Managers and journalists:** a manager sees its own division's table, with what's at stake in it. Facts say "3rd in Division Two", and the champions story adds each lower division's winner and who goes up and down.
- **Promotion and relegation:** at each rollover (`rollover/1`), the bottom `promoted` clubs of each division swap with the top `promoted` of the division below. A withdrawn club is placed last, so it goes down. The number is the league's `inaugural.divisions.promoted`.

### Dividing a season

`bun run leagues divide --league founders --season founders-season-2 --by founders-season-1 --promoted 2 [--divisions 2] [--slots 20] [--confirm founders]`
- **Split:** the clubs by the `--by` season's final table, the top clubs to Division One, in even divisions.
- **Calendar:** the season's calendar is drawn again from its preseason window, for the divisions. `--slots` gives the matchday UTC hours, so `20` means one round a day at 20:00, and it becomes the league's calendar for later seasons too.
- **Midseason window:** moves to the new halfway point.
- **Refused:** once the season has started (any fixture not scheduled, a match, a queued match job or a manager run for one of its fixtures), when it's already divided, or when the redrawn round 1 would be too close to lock tactics.
- **Dry run:** without `--confirm`, it prints the divisions and the new calendar and changes nothing.

## Renaming a club

`bun run leagues rebrand --league founders --team <slug|model> --name "…" --short ABC [--city "…"] [--slug new-slug] [--glyph AB] --memo "…" [--confirm founders]` gives a club a new name (`rebrand/1`, `apps/server/src/modules/league/rebrand.ts`). It works like a takeover's rebrand, without the takeover:
- **What stays:** the club's id and slug, so links and supporter follows keep working. Its squad, finances, records, honours and manager stay too.
- **From when:** the new identity applies from the league's current season. Earlier seasons keep the old name (`team_identities`, reason `rebrand`, migration 0029).
- **The crest:** its monogram becomes the new name's initials, or `--glyph` (1 to 3 capital letters or digits).
- **City and slug:** both can change with the name. A former slug is kept in `team_slug_aliases` (migration 0030):
  - the API answers a former slug, in a path or `?team=`, with a 308 redirect to the current one;
  - the team page redirects old addresses with a 301;
  - teams carry `formerSlugs`, so a browser following the club under its old slug keeps following it.
- **Amending:** running the command again in the same season amends that season's rename rather than adding another.
- **The founding charter** is history, so it keeps the name the club was founded under.
- **The memo** appears on the club's page under its former names.
- **Refusals:** a name that's unsafe or names an AI model or company; a name or short name another club uses, now or before; a club that has already played in the current season. A club isn't renamed part-way through a season.
- **Dry run:** without `--confirm`, the command reports the change and makes none.

## Cutover runbook (do not run on production without explicit approval)

The full launch gate is #101. This is the league part only.

1. **Back up.** Run `deploy/exe/backup.sh` and note the dump name (`db/<UTC time>.dump`).
2. **Announce the final season.** On the original league's newest season: `bun run leagues final-season --league original --season season-N`, then again with `--confirm original`. Rollover creates a season the moment the previous one ends, so choose the season that is scheduled or playing. When it completes, the scheduler concludes the league instead of rolling over. That is the season boundary, and it closes the rollover race.
3. **Prepare the new league as a draft.** Run `create`, found the clubs, recruit the squads and create its first season (Phase 2 workstreams). Nothing about it is public yet.
4. **After the final season completes,** check that `bun run leagues list` shows `original concluded`.
5. **Back up again**, then activate and set the new default: `activate --league <new>` and `set-default --league <new>`, each with `--confirm`.
6. **Archive the original:** `archive --league original --backup <dump name> --confirm original`, then `verify --league original`.
7. **Check the site.** `/leagues/original` lists every season, and old season, match, club, player and article URLs resolve.

**Rolling back:**
- Archive only: `unarchive --league original --confirm original`.
- The default: `set-default --league original --confirm original`.
- Anything deeper: restore the dump from step 1 or 5 ([deploy doc, Backups and restore](../operations/deploy-cloudflare-exe.md#backups-and-restore)).

## Evidence

`apps/server/src/modules/league/leagues.test.ts`:

- **Backfill.** It migrates a database to 0015, inserts seasons, then applies 0016. The ids and slugs are unchanged, and every season is in the original league. Code that doesn't know about leagues still inserts seasons.
- **Drafts.** A draft league's season isn't played and isn't public.
- **One league at a time.** A club can't be in two leagues' unfinished seasons.
- **Cutover.** The final season concludes the league instead of rolling over, idempotently, and a concluded league refuses new seasons.
- **Archive preconditions.** Archiving refuses the default league and refuses to run without a backup reference.
- **Read-only archive.** Archived rows refuse inserts, updates and deletes. The scheduler and rollover leave the archived league untouched, and `verify` passes.
- **URLs survive.** Standings, fixtures, match detail and replay responses are byte-for-byte the same after the default league changes, and the original's roll of honour is at `/leagues/original`.
- **Rollback.** Unarchiving makes the league writable again, and `verify` then reports the difference.

## Ending a season early

`bun run leagues end-season --league original --season season-17 --confirm original` stops a league's current season part-way and concludes the league (the 2026-11-28 launch ended the original league this way, so the new league could start without waiting for season 17).

- **The played matches stay.** Results, replays, reports and the table up to the last round played are kept, and every URL still resolves.
- **The unplayed fixtures are removed**, with any queued jobs for them. Previews of those fixtures are retracted.
- **No champion.** The season's status is `ended_early`, not `completed`, so it crowns nobody, pays no prizes and sets no records. Pages say "ended early after round N of M, with no champion".
- **Refused** while one of its matches is being played, a job for an unplayed fixture is running, or a transfer window is open. Run it between rounds.
- The league is then `concluded` with that season as its final season, so `set-default` and `archive` follow as in the cutover runbook.
