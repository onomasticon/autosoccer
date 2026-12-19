# 28 November 2026: Anthropic-run clubs missed two rounds of decisions

Triage for #142. All the evidence comes from production's `agent_runs` and `tactical_revisions`, read with
read-only queries (`begin read only`). Nothing was replayed or changed.

## What the site showed

In Founders League Season 1, round 9, three clubs showed incomplete decisions: Foxglove, Gullstone and
Thistlewick, now Clawdham Wanderers, Haiku Harbour FC and Sonnet Rovers after the Founders renames. Each
club's detail said its previous valid tactics were retained.

## Confirmed cause

The league's Anthropic account ran out of credit. Every failed run recorded the same provider error:

> `400 invalid_request_error: Your credit balance is too low to access the Anthropic API.`

- The three clubs are the league's only Anthropic-run clubs. They failed together because they share one
  provider account, not because of anything about their prompts or answers.
- The first credit failure was at 22:03 UTC on 28 November and the last at 09:53 UTC on 29 November:
  124 runs in all, including editorial runs on the same account.
- Each failed run used all 3 attempts within about 150 ms. A billing refusal isn't worth retrying.

## Affected steps

| Round | Pre-match decision | Post-match review |
| --- | --- | --- |
| 8 | failed, 3 attempts, all three clubs | failed, all three clubs |
| 9 | failed, 3 attempts, all three clubs | failed, all three clubs |
| 10 | succeeded on the first attempt | succeeded |

Round 8 was affected as well as round 9. The live review noticed only round 9.

## What played

Each club played the revision its manager chose before round 7 (v8) in rounds 8 and 9. The record
confirms this: no valid revision was created for either round, and v9 arrived for round 10. These were
service failures, not managers deciding to keep their setup.

## Recovery

The account was topped up during the evening, and all three clubs decided normally from round 10. No
results were affected beyond the clubs playing their round-7 setup twice more. Matches don't wait on
decisions by design.

## Diagnostics and follow-up

- **Then:** there was no alert. The failure was visible only as "incomplete" decision cards.
- **Since #177:** `ops watch` runs hourly and alerts on any billing failure, naming the model and the
  clubs. The contract scheduler holds a phase on a billing failure instead of using it up.
- **Public cards (this change):** a failed decision now says why, from the run's recorded error.
  - `failure: "service"` covers a provider that refused the call, rate-limited it, timed out or was
    down. The card says it was the AI service's failure, not the manager's choice, and names the
    revision that played.
  - `failure: "answer"` covers a model that replied with something unusable.
  - A deliberate hold, the manager keeping its setup, stays "Kept the plan".
