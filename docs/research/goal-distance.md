# Where goals come from, and the keeper that fixes it (controller 3.1)

**Question.** In the Founders League's Season 2, nearly every goal seemed to come from long range. Is that what the simulator does, and why?

**Answer.** Yes. Long shots were scoring about 8 times as often as in real football, mostly because of how the keeper was controlled, not because of the engine's physics. Controller 3.1 gives keepers a better shot-stopping routine: long shots now score 4–5% of the time, close-range finishes still go in, and goals per match fall from 3.46 to 1.38. It applies only to matches a season plays from a chosen round. Every recorded match replays on controller 3.0 exactly as it was played.

## Method

- **Matches.** The 50 completed Season 2 matches: real clubs, player ratings and each manager's tactics, exported from the database as match requests (7-a-side, 60 × 38 m pitch, 8 m box, 5 m goal, ball control).
- **Runs.** Each request was re-run under 4 extra seeds (200 matches) through `@autosoccer/sim-adapter`'s `runMatch`, the same path as official matches. A held-out run used 4 further seeds.
- **What counts as a shot.** A full-power kick (power ≥ 0.9) from the attacking half whose line crosses the goal line within 1.5 m of the frame. The distance is measured from where the ball was struck, taken from the replay's own kick events.
- **Harness:** [`scripts/shot-study.ts`](../../scripts/shot-study.ts). It is read-only and touches no database.

```sh
bun scripts/shot-study.ts play --in requests.json --seeds 4 --shard i/10 --label baseline   # ×10 in parallel
bun scripts/shot-study.ts report
```

Re-running the 30 matches played before this study gave 95 goals against 94 in the official record, so the measurement matches what happened.

## Results (200 matches each)

| Controller | Goals/match | Shots/match | Goals from inside the box | Goals from 15 m+ | Scored, inside the box | Scored, 8–15 m | Scored, 15 m+ | Shots caught |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 3.0 (before) | 3.46 | 7.4 | 9% | 58% | 48% | 58% | **39%** | 21% |
| 3.1 draft 1 | 1.80 | 7.7 | 20% | 39% | 43% | 33% | 13% | 30% |
| **3.1** | 1.38 | 8.1 | 30% | 26% | 47% | 28% | **5%** | 43% |
| **3.1, held-out seeds** | 1.38 | 7.6 | 29% | 20% | 49% | 33% | **4%** | 40% |

A 15 m shot here is about 26 m on a full-size pitch. In real football, long shots score roughly 3–5% of the time and most goals come from inside the box.

## Why 3.0's keeper let long shots in

- **It only reacted to shots near its goal.** It moved toward a ball coming at its goal only once the ball was within about 20 m. A shot struck from 25 m got no reaction until it was well on its way.
- **It couldn't catch a ball that crossed its reach between decisions.** Controllers decide 10 times a second, and the engine applies a catch only on the tick it is asked for, when the ball is already within reach (about 1.3 m). A 20 m/s shot covers 2 m between decisions.
- **It ran at the ball.** Catch difficulty depends on the ball's speed relative to the keeper, and above 28 m/s a catch isn't allowed. Sprinting toward a fast shot added the keeper's speed to the ball's (draft 1 had the same flaw: it reached more shots but fumbled 37% of catches).
- **Its positioning was crude.** It stood 1.4 m off the line at a quarter of the ball's sideways offset.

## What controller 3.1's keeper does

- **Spots shots from any distance:** any moving ball whose path crosses its goal mouth (±0.8 m).
- **Steps across and sets itself:** it moves sideways onto the ball's path at its own depth, so the shot arrives at a keeper who is standing still (catchable, or blocked by its body).
- **Rushes out only when needed:** it does so only if it can't get across in time, and otherwise gets as close as it can to where the ball will cross the line.
- **Narrows the angle:** when no shot is coming, it stands on the line from the centre of the goal to the ball, 0.8–2.8 m off its line depending on how far away the ball is.

Engine rules are unchanged (reach, catch chance, fumbles parried away from goal). Outfield play is unchanged: 3.1 is 3.0 with a new `keeper()` routine.

## How it's rolled out

- **Request field.** A match request names the revision in `config.controller: "3.1"`. Without it, a ball-control request plays controller 3.0, which is frozen (an adapter test pins its hash). Adapter 1.4.0.
- **Per season.** `seasons.controller_from_round` (migration 0036) sets the first round played on 3.1:
  - New seasons use 1.
  - Seasons already under way are null (3.0 throughout) until an operator switches them, from a round nobody has started yet:

  ```sh
  bun run ops controller:switch --season founders-season-2 --from 10            # dry run
  bun run ops controller:switch --season founders-season-2 --from 10 --confirm
  ```

  The switch is refused if that round, or any later one, has already been released.

## Not yet

- **Attackers.** Players still shoot as soon as they're within their tactic's shooting range with a fairly clear line (early 25 m, balanced 18 m, selective 13 m at 7-a-side), so only about 10% of shots are taken inside the box. The next step is to shorten those ranges and have players pass or dribble closer when that beats the shot on offer. That should bring goals per match back up, with more of them from close range.
- **Managers adapt by themselves.** Managers can see their own match records. With long shots no longer paying, the "early" shooting setting (26 of 60 Season 2 setups) should stop looking attractive.
