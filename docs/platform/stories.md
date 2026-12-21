# Developing stories (story/1, #204)

After each round, the story engine reads the official record, finds what is worth talking about,
and has the right voices publish about it. It writes posts (`social/1`), never official reporting,
and nothing it does can affect a match or the season.

## How a round is processed

`tickStories` runs on every scheduler tick, after cast and media sync and prediction settling. It
finds each live league's newest season's fully played rounds that haven't been processed yet, and
for each one, `processRound`:

1. **Extracts events** from the record (`social/events.ts`). Each event is stored once per dedupe key.
   - `left-out`: a club's clear leading league scorer (at least one goal, strictly ahead of
     everyone else at the club) started the club's previous match but not this one, while fit,
     registered and not replaced for injury. A player who hasn't been starting for a while isn't
     "left out" again, and posts name a replacement only when the record shows exactly one.
     An injured or departed player isn't "left out": the reason is on record, so there's no debate.
   - `returned` / `stayed-out`: the next match of a player with an open selection story.
2. **Opens, develops or resolves stories.** A `left-out` in a match the club didn't win opens a
   selection story (a win quiets it). A return resolves it; staying out marks it developing.
3. **Ranks actions** by stakes (a defeat over a draw, more goals over fewer) and unresolved history
   (follow-ups rank first), then publishes within the round's budget (8 posts by default). Each
   voice speaks at most once a round.
4. **Marks the round processed** (`story_rounds`, with a summary of events, stories, posts and
   anything skipped and why). A repeated or retried tick publishes nothing twice.

Rounds that finished more than 24 hours before the engine first sees them are marked processed
without posts, so switching it on never floods the league with stale coverage.

## Who says what

| Story step | Voice | Format and label |
| --- | --- | --- |
| Left out | The club's fan channel questions it and predicts a return | reaction · prediction |
| Left out | The club's patient supporter group backs the replacement | fan statement · statement |
| Left out | The tactics creator reads the match from the recorded setup | analysis · analysis |
| Returned | The fan channel revisits its take, linking the original | revisit · opinion |
| Stayed out | The fan channel owns its wrong prediction | revisit · opinion |
| Every round | The watchalong's round thread | watchalong · opinion |

Every post passes the `social/1` checks (citations, no quotes, official scorelines only, hedged
predictions, the knowledge cut-off). Posts are never edited; predictions settle from the record.

**No invented reasons.** The record says who started, not why. Posts say plainly that no reason is
on record, and the tests fail if a post explains a selection (injury, discipline, a fall-out).

## Writers

Posts are written by **GPT-6.3** (`gpt-6.3-astra`, OpenAI, called direct) in each voice's own words.
The model gets the outlet's brief (format, motive, stance), its host's voice, the facts it may
cite, the template writer's outline, and the voice's latest five posts, so it doesn't repeat itself.

- **The same checks as the templates** (`social/validate.ts`), plus two for model drafts
  (`modelProblems`):
  - every number, in digits or words (two to twenty), must appear in the facts;
  - no gendered pronouns, because nothing on record says how anyone identifies.
  A rejected draft gets one repair turn with the problems listed.
- **Budget:** each season has a `stories` ledger account, granted the same as one club
  (`budget_per_team_micro_usd`). Every call reserves its worst case first and is charged what it
  cost. Club accounts are never touched.
- **Fallback:** if the account can't cover a call, the provider fails, or the draft still fails the
  checks, the template writer (`social/writer.ts`) writes the post. The post's `writer` field
  records which one wrote it, and pages disclose it.
- **Retries:** each post is one `agent_runs` row (`agent_kind 'story'`). A retried job reuses a
  succeeded draft, and doesn't call again after a failure.
- **Where it runs:** only in the worker. The scheduler enqueues `stories.round` for each finished
  round, and no page render makes a call.
- **Configuration:** `STORY_WRITER=openai|offline`, defaulting to `openai` when `OPENAI_API_KEY` is set.
- **Cost:** about 3.4 cents a post (9 posts for $0.31 in the demo run). That's roughly $4 a season
  at 7 posts a round, well inside one club's $10.

`bun run story:demo -- --outcome return --writer openai` writes the demo with the model
(`with-openai-token`). Without `--writer`, the templates write it.

## Club news (signings and finances)

After the selection stories, each round covers what happened off the pitch since the previous
round (`social/club-news.ts`). It shares the same publishing budget and the same "one post per voice
a round" rule, with at most 3 club-news posts.

- **Signings:** a contract signed through free agency, or a completed transfer with its fee. The
  league's transfer insider breaks it down, and the buying club's fan channel welcomes the player.
- **Finances:** an emergency or support loan from the league lender, or a club entering
  administration. The finance creator explains it, and the club's patient supporter group responds.

Each post cites the event's own record (`player_contracts`, `club_loans`, `administrations`) and
says nothing about why a club did it. Administrations come first, then loans, then fee transfers,
then free agents by rating.

## Fan lore (lore/1)

What the voices remember and keep coming back to (`social/lore.ts`, table `lore`). Each piece of lore
rests on a statement from the record (its basis), names the voice that started it, and is opinion,
never stated as fact. It's read after club news in each round, within the same budget (at most 2
lore posts a round). It's saved even when no post fits that round.

- **Cult heroes:** a player who isn't their club's leading scorer but has scored the winning goal in
  2 one-goal wins this season. The winning goal comes from the score recorded after each goal; an
  own goal doesn't count. The club's fan channel adopts them and gives them a nickname (for example
  "Nair the Decider"), which lasts beyond the season.
- **Running jokes:** a club on a run of 4 or more league matches without scoring, or 4 or more
  draws. The league's satire voice names the run and returns to it as it grows, and posts once more
  when it ends. A club has one running joke at a time; a run of goalless draws counts as the
  goalless joke. No two clubs in a league share a joke's name. In Season 2, a threshold of 3 would
  have started 23 jokes; at 4 it would have started 5.
- **Later posts:** the clubs' active lore is passed to the writer as shared nicknames and jokes it
  may use, without numbers (a writer may only state numbers from its facts).
- **Club page:** "Fan lore" lists each club's lore, its basis, the voice that started it and when,
  and is marked as opinion. It comes from `GET /api/v1/teams/{team}/supporters`, in `lore`.

## Off-day creator stories

On a day with no league fixture, after 12:00 UTC, the scheduler queues one `stories.offday` job per
active league (`social/offday.ts`). That covers the midseason break, and also preseason and the days
between seasons, when the voices draw on the latest season with results. Two voices publish from the
record:

- **Prospect watch:** the league's tactics creator profiles a young player (21 or under) who has
  started at least 3 matches, and at least half of their club's matches, in that season. The fact is
  their age, starts and goals. Each player gets one profile a season.
- **Looking back:** the league podcast revisits a prediction a voice got wrong that season, quoting
  the claim as written. The original post stays up. Each prediction is revisited once, and the
  excerpt is read aloud like other podcast posts.

Dedupe keys carry the date, so a retried job publishes nothing twice. A day with no prospect and no
wrong call publishes nothing.

## Speech (speech/1)

Podcast excerpts and watchalong threads are read aloud by **gpt-audio-1.5** (OpenAI, through Chat
Completions). `gpt-4o-mini-tts` shuts down on 2027-01-06, and OpenAI names gpt-audio-1.5 as its
replacement.

- **What's read:** the published post, title then body, word for word. A score such as 1–0 is read
  as "1 to 0".
- **Transcript check:** the voice's own transcript must match at least 97% of the post's words, in
  order, counting extra words against it. Anything else is discarded, so nothing is heard that
  isn't on the page.
- **Voices:** each host keeps one of the 13 voices (seeded by their person id). The delivery notes
  come from the outlet kind and the host's persona.
- **Storage:** `audio/<post slug>.mp3` in the replay store (R2 in production). It's served by
  `GET /api/v1/posts/{slug}/audio` and proxied same-origin at `/posts/{slug}/audio.mp3`. The post's
  `audio` field says it was read aloud, by which model, and how long it runs, and the page says the
  voice is AI.
- **Cost:** charged to the same `stories` account as the writer. In the demo, five threads of about
  20 seconds each cost $0.025–0.030 apiece. No budget, an outage or a transcript that strays
  means no audio; the text post stands. A retried job never pays twice.
- **Where it runs:** `stories.speech` jobs, queued when such a post is published.
  `bun scripts/stories-speech.ts [--limit n] [--confirm]` voices existing posts (it's a dry run
  without `--confirm`).
- **Configuration:** `STORY_SPEECH=on|off`, defaulting to `on` when `OPENAI_API_KEY` is set.

## Reproducing the two-match story

```sh
createdb autosoccer_story_demo   # or via docker compose exec db …
DATABASE_URL=postgres://…/autosoccer_story_demo bun packages/db/src/migrate-cli.ts
DATABASE_URL=postgres://…/autosoccer_story_demo bun run story:demo -- --outcome return
```

From seed 20270209, Red Rock Rovers' AI manager leaves out Runa Dahl (their clear leading scorer,
3 goals) in round 4, a 0–1 defeat to Saltmarsh Athletic, and recalls Dahl in round 5. Dahl doesn't score
on returning. In a scan of 236 seed and club pairs (seeds 20270201–59 × 4 clubs), 8 were defeats, and
in none did the returning scorer score: at about 0.6 goals a match that's the rare step. So the
"returns and scores" revisit is covered by the writer's tests, not by this demo. The script uses a scripted offline manager for that one
club (`social/scenario.ts`); the engine only reads the record, and the rest of the league plays
normally. Alternate outcomes: `--outcome stays-out` (left out in both rounds: the prediction is
marked wrong and the fan channel owns it) and `--outcome routine` (nobody left out: no stories, one
round thread a round). The script refuses any database whose name doesn't contain `demo` or `test`.

Outlet and person names come from seeds that include database ids, so they differ between fresh
databases; the events, stories, voices' roles and the shape of every post don't.

## Adding a trigger or a voice

- **Trigger:** add an event kind to `story_events` and `extractEvents`. Read only the record, and
  skip the event whenever the record already explains it.
- **Voice role:** add a `Role` to the writer with its templates, and an action in `processRound`
  choosing the outlet by kind and stance. Cite a fact for every factual sentence.

## API and pages

- `GET /api/v1/stories` (`?team=`, `?season=`) and `GET /api/v1/stories/{story}`: the story with its
  timeline of recorded events and posts.
- `/stories/:slug` shows the timeline; a post that belongs to a story links to it.

## Rollout

Additive migration (`0044_stories`). The engine starts on deploy, processes only rounds finished in
the last 24 hours, makes no model calls, and logs and retries next tick if anything fails.

## Where spectators see it

- **The feed** (`/feed`, in the menu): developing stories and the latest posts. **Following** filters to
  posts from followed channels, people and stories, and from the followed club's own voices.
- **Following:** people, channels and stories have a Follow button (stored on the device only, like the
  followed club: nothing is sent to the server, and cached pages stay the same for everyone).
- **Homepage:** "From the stands" shows the latest developing stories, open ones first.
- **Match centre:** "The debate" lists the posts about that match, first paragraph only.
- **Club page:** "Talking points" lists the club's stories. **Player page:** "Talked about" lists
  stories about the player.
- Every post card links to its story; the story page links to the match records and the people.

## The people around clubs and leagues (cast/1 staff)

`syncStaff` runs each tick after media sync (and in `bun run cast sync`). It is idempotent.

- **Club staff:** owner, sporting director, assistant coach, chief scout and academy director. They
  are fictional people seeded once per club.
- **Captain:** a real roster player, the club's current player with the most league starts, picked
  once per club and season. A captain who leaves the club or retires hands the armband on at the
  next sync.
- **League officials:** a commissioner, a three-referee panel, a disciplinary officer, a finance
  officer and a players' representative, plus three agencies.
  - Every current player is represented by one agent, picked from the player's id.
  - The referee panel reviews records. The simulator applies the laws of the game, so no referee
    decides a match.
- **Briefs:** every role has a responsibility, an access (what it can see) and an incentive (what
  it wants). These are listed in `BRIEFS` in `cast/staff.ts`.
- **Advice:** `GET /api/v1/teams/{team}/staff` returns each staff member's advice for the next
  decision, read from the record. The club page shows it under "Around the manager".
  - The owner reads the table, with ties shown as "joint".
  - The director reads the season's scorers and the last team sheet.
  - The assistant reads the last match.
  - The scout reads other clubs' scorers.
  - The academy director reads graduates' starts.
  - The advice can pull against the manager's choices. It is never passed to the model: the AI
    manager decides.
- **League page:** `GET /api/v1/leagues/{league}/cast` returns the officials and agents, which the
  league page lists.
## Withdrawing a story (recovery)

If the engine publishes coverage from a misread of the record, the story is withdrawn rather than
edited or deleted. This is for engine bugs only: a voice changing its mind is a revisit.

```sh
bun run stories list --league founders
bun run stories withdraw --story <slug> --reason "<why, for readers>"            # dry run
bun run stories withdraw --story <slug> --reason "<why, for readers>" --confirm
```

The story's status becomes `withdrawn`, and its posts stay readable at their addresses with a note
giving the date and the reason. Withdrawn posts leave the feed, archives and story lists. Nothing is
edited or deleted, and predictions keep their outcomes. The command is idempotent.

## Consequences (consequences/1)

Only verified records move anything, never posts, so nothing can amplify itself. Every effect is
bounded and is logged in `consequences` with its inputs, once per cause, so a retry never rerolls it.

- **Settled predictions** (`settlePredictions`) move the outlet:
  - **Credibility:** +3 for a right call, −2 for a wrong one, kept within 5–95. The net change in
    a season is capped at ±15.
  - **Reach:** +4% for a right call, −1% for a wrong one. The net change in a season is capped at ±25%.
  - Small voices that call it right earn attention this way. The outlet page shows the track
    record and what each call changed.
- **Supporter sentiment** (`applySentiment`, each tick): every official result moves the club's
  mood within −100..100.
  - A win is +6, a draw 0 and a defeat −6.
  - It's −3 more while a selection story at the club was unresolved going into the match.
  - A new season starts at half of the last one's mood.
  - It's shown on the club page, and `GET /api/v1/teams/{team}/supporters` returns it.
- **Manager context:** the pre-match prompt gets one line saying how the supporters feel and why,
  marked as context only. It's not a new call, and nothing changes a lineup, a result or a rule.
- **Renewal terms:** a renewal's wage is the market wage moved by the player's loyalty (persona/1,
  ±3%) and the supporters' mood (±2%), never more than ±5%. A loyal player at a happy club takes a
  little less, and a mercenary at an unhappy one asks a little more. A player with no persona
  renews at the exact market wage. The manager's renewal facts show the cost and the reason, plus
  the supporters' mood as context. Each renewal is logged once (`renewal:<contract id>`) with its
  inputs. The economy surrogate still models renewals at the market wage; the effect averages
  about zero across a squad.
- **Former players:** when a story concerns a club that the league podcast's host (a retired
  player) played for, the host comments on their old club. The post cites their seasons there,
  from registrations.
