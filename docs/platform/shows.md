# Round shows (show/1, #205)

Two programmes per completed round, produced by the worker, played in the browser.

- **Rewind** is the narrated highlights show. A calm narrator goes from ground to ground, one chapter
  per fixture in kickoff order. Each chapter has pre-match context, verified replay clips with
  live-style commentary, then the result. The episode closes with all results, the table,
  confirmed upcoming fixtures and credits.
- **After the Whistle** is the hosted discussion show, with an anchor, an analyst and a rotating
  guest drawn from the league's voices (#204). Its segments are: cold open, match of the round,
  around the grounds, off the pitch, the interview, next up, and Keep the Receipts.

The written round coverage stays as it is.

**Status:** Rewind ships first, with the shared playback (this PR). After the Whistle follows on
the same rundown, player and reconciliation. Until then the archive lists Rewind only.

![Rewind playing a goal clip](../media/shows/show-desktop-clip.jpg)

## Code map

| Piece | Where |
| --- | --- |
| Round facts frozen at the cutoff | `apps/server/src/modules/shows/facts.ts` |
| Rundown blocks and the one-clock layout | `shows/rundown.ts` |
| Rewind's plan (cards, clips, lines) | `shows/rewind.ts` |
| Model rewrite of presenter lines, with checks | `shows/script.ts` |
| Voicing lines, by priority, within the budget | `shows/voice.ts` |
| Producing and publishing an edition | `shows/produce.ts` |
| Startup and per-tick reconciliation | `shows/reconcile.ts` |
| API (`/api/v1/shows`, `/shows/:slug`, audio) | `shows/routes.ts` |
| Player, archive and show pages | `apps/web/app/components/show/`, `routes/shows.tsx`, `routes/show.tsx` |

A demo from a clean seed: `DATABASE_URL=…_demo bun scripts/shows-demo.ts --rounds 5`.

## Editions

`show_editions` holds one row per league, season, round, programme and version. Each row stores:

- status: `preparing`, then `published` or `failed`;
- the editorial cutoff: facts, stories and the schedule as of the round's last result;
- the timed rundown;
- duration, cost and timestamps.

A correction publishes a new version that supersedes the old one, so no duplicate show is created.
`stories.show` jobs are keyed `show:<programme>:<season>:<round>`. A retry skips published work and
re-runs a failed or stalled edition; the two programmes fail independently.

**Reconciliation.** This runs on worker startup and on each scheduler tick. For each active league,
it finds the latest completed round in the latest season that has results, looking back to the
previous season when the new one has none. It then queues any missing editions for that round,
ahead of other work. It never reopens seasons or reruns matches. After that, every newly completed
round gets both shows.

## Rundown (show/1)

A rundown is a list of chapters and a list of timed cues on one clock, in seconds:

- `speech`: speaker (person, role, affiliation), text, and an optional audio URL. Captions always
  show; audio plays when it exists.
- `clip`: a match, a tick range, a playback rate (1, or 0.5 for slow-motion replays) and the score
  at the clip's start. The score bug comes from the official events up to the tick being shown.
- `card`: a title, fixture, result, table, fixtures, missing-footage, prediction, receipt or
  credits card. Each card lists its sources.

Clips come only from verified moments. A goal is an official event confirmed by the replay; a
keeper catch is a replay `catch` of a ball at 11 m/s or faster (the highlights rules in
`highlights.ts`, shared with the match viewer). Overlapping windows are merged. When a match has
no replay file, a missing-footage card names the gap at that point.

**Spoilers.** Chapter titles, cards and narration never reveal a result before its highlights
have played. The final table comes after the last match.

## Voices and speech

The writer is the story writer (GPT-6.3, with the template fallback) using the same checks:
numbers only from facts, no invented quotes, no gendered pronouns, and labels kept distinct.
Speech comes from speech/1 (gpt-audio-1.5); the speech has to match the script word for word.
Both are charged to a `shows` ledger account, granted one club's budget a season. When it runs
out, an episode plays captioned, without audio.

Each episode gets an allowance of the account's remainder ÷ rounds left ÷ 2 (two programmes), with
about a third for rewriting lines. Lines are voiced in priority order (opening, goals, results,
the table) until the allowance runs out; the rest are captioned, and the page says how many. A
take whose transcript strays from the script gets one retry under its own key, then the line
stays captioned. In the demo, a five-round season's 90-second edition cost 5–20¢.

## After the Whistle cast

- **Anchor:** the host of the league podcast.
- **Analyst:** the host of the league's tactics outlet.
- **Guest:** rotates among club fan channels, supporter groups and former players, preferring
  voices with a stake in the round and fewer recent appearances.

The interview asks a manager about their match. The answer is that manager's own recorded
post-match review (the lesson and summary from the post-match decision path), labelled as such
and naming the manager's model. The host never writes the guest's answer. With no review on
record, the segment becomes a panel discussion.

The named prediction in **Next up** is published as a post with a recorded prediction (#204), so
it settles from the official result and feeds the speaker's credibility. **Keep the Receipts**
opens the next episode with predictions settled since the last one: the original call, the
result, and the speaker's response.
