# Manager opportunities (opportunities/1, #197)

`league/calendar.ts` lists every decision a manager gets in a season. Before this, two of them were
counted but never run: the **season strategy** and **daily management**. Both now run on the
worker, through the club's own model. Each is one bounded call, metered against the club's season
compute budget like its match decisions.

A manager may always decline, and nothing forces an action. If a call is missed, fails, or can't be
paid for, nothing changes: no memory, no tactics, no money.

## Season strategy

- **When:** once per club, from the preseason window opening until round 1 kicks off. The job is
  `manager.season_strategy:<season>:<team>`.
- **What the manager sees:** its squad with ratings, its first opponent, the club's finances and
  supporters, its memory, and where it finished last season.
- **What it writes:** a headline, a short plan and up to three priorities. Output, thinking included, is capped at
  8,000 tokens, as reasoning models count their thinking as output.
- **Where it's kept:**
  - `manager_strategies`, one row per club and season;
  - the manager's memory notes, as `Season plan (<season>): <headline>`;
  - the club page, as "Season plan", labelled as the manager's own AI-written plan that isn't
    part of the record.
- **A missed strategy:** after round 1 has kicked off, the call isn't made and the run is recorded
  as missed.

## Daily management

- **When:** once per club per day, in the calendar's management window (14:00–18:00 UTC by
  default), from the preseason to a day after the last fixture. The job is
  `manager.management:<season>:<team>:<date>`.
- **What the manager decides:** do nothing (`none`), or keep one short note to self (`note`), which
  goes to the top of its memory notes. Output, thinking included, is capped at 4,000 tokens.
- **Match decisions come first:** the call only runs while the club's remaining budget still covers
  worst-case pre- and post-match decisions for every fixture it has left, plus this call. So
  management can never cost a club a match decision. When it stands aside, the run is recorded as
  `skipped_budget` with that reason.
- **A missed window:** after the window closes, the call isn't made.

## Pauses

While a season is paused (pause/1), nothing is queued. A queued strategy waits: its job retries,
with backoff capped at 5 minutes, for about a day. A management day is skipped.

## Costs

`GET /api/v1/seasons/{season}/opportunities` reports, per club, the strategy's outcome and every
management outcome (notes, no-ops, skipped, missed), with what they cost, plus totals per model.
`GET /api/v1/teams/{team}/strategy` gives one club's plan and record.

Live check (`scripts/opportunities-demo.ts`, Claude Opus 5.5, four clubs): four strategies and four
management days cost $0.149 in total. At about 1.5¢ a management call, a club's daily management for
a 24-day Founders season is about $0.36 of its $10.

## Settings

- `MANAGER_SEASON_STRATEGY=on|off` (default `on`): turns on the scheduler hook for both
  opportunities.
- `MANAGER_MANAGEMENT=on|off` (default `on`): turns daily management on or off on its own.

No model call ever runs in the simulator or in page rendering.
