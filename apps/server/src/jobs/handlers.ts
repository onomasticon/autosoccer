/** All background job handlers, wired together (used by the worker process and CLIs). */

import type { Db } from "@autosoccer/db";
import type { ReplayStore } from "@autosoccer/sim-adapter";
import type { Logger } from "../log.ts";
import type { LlmClient } from "../modules/agents/llm.ts";
import { opportunityJobHandlers } from "../modules/agents/opportunities.ts";
import { type ComputeGate, enqueueManagerJobs, managerJobHandlers } from "../modules/agents/service.ts";
import { contractJobHandlers } from "../modules/contracts/scheduler.ts";
import { offlineEditorialLlm } from "../modules/editorial/offline.ts";
import { editorialJobHandlers, enqueueEditorial } from "../modules/editorial/service.ts";
import { settleFinances } from "../modules/finance/settle.ts";
import { foundingJobHandlers } from "../modules/founding/inaugural.ts";
import { settleInjuries } from "../modules/injuries/injuries.ts";
import { type EditorialGate, editorialGate, ledgerGate, showsGate } from "../modules/ledger/service.ts";
import { MATCH_JOB, matchJobHandler } from "../modules/matches/service.ts";
import { SHOW_JOB, showJobHandler } from "../modules/shows/index.ts";
import type { ProduceDeps } from "../modules/shows/produce.ts";
import { storiesJobHandler } from "../modules/social/engine.ts";
import { offlineWriter, STORIES_ROUND_JOB, type StoryWriter } from "../modules/social/model-writer.ts";
import { OFFDAY_JOB, offDayJobHandler } from "../modules/social/offday.ts";
import { SPEECH_JOB, type SpeechDeps, speechJobHandler } from "../modules/social/speech.ts";
import { transferJobHandlers } from "../modules/transfers/window.ts";
import type { JobHandler } from "./worker.ts";

export interface PlatformDeps {
  db: Db;
  store: ReplayStore;
  /** Model client for the AI managers. */
  llm: LlmClient;
  /** Phase 2: the client for each manager's own model (default: `llm` for everyone). */
  llmFor?: (model: string) => LlmClient;
  /** Phase 2 founding: the client a founder answers through (default: llmFor, then `llm`). */
  founderLlmFor?: (model: string) => LlmClient;
  /** Model client for the AI journalists; without it no articles are written. */
  editorialLlm?: LlmClient;
  gate?: ComputeGate;
  /** Meters the journalists against the season's editorial budget (default: the ledger). */
  editorialGate?: EditorialGate;
  log?: Logger;
  halfDurationSec?: number;
  /** Writes the voices' posts (story/1); the templates by default. */
  storyWriter?: StoryWriter;
  /** Reads podcast and watchalong posts aloud (speech/1); off without it. */
  speech?: SpeechDeps | null;
  /** Produces the round shows (show/1); templates and captions only without it. */
  shows?: ProduceDeps;
}

export function buildHandlers(d: PlatformDeps): Record<string, JobHandler> {
  return {
    // The voices' posts for a finished round (story/1), enqueued by the scheduler.
    [STORIES_ROUND_JOB]: storiesJobHandler({ db: d.db, writer: d.storyWriter ?? offlineWriter }),
    [OFFDAY_JOB]: offDayJobHandler({ db: d.db, writer: d.storyWriter ?? offlineWriter }),
    [SPEECH_JOB]: speechJobHandler(d.speech ?? null),
    [SHOW_JOB]: showJobHandler(
      d.shows ?? { db: d.db, store: d.store ?? null, llm: null, speak: null, gate: showsGate(d.db) },
    ),
    [MATCH_JOB]: matchJobHandler({
      db: d.db,
      store: d.store,
      halfDurationSec: d.halfDurationSec,
      // After every official result (asynchronously, never during the simulation):
      // managers review it, and the newsroom writes about it.
      onCompleted: async (fixtureId) => {
        // Result income (idempotent; the scheduler's reconciler would also catch it next tick).
        const [f] = await d.db<{ season_id: string }[]>`select season_id from fixtures where id = ${fixtureId}`;
        if (f) await settleFinances(d.db, f.season_id);
        // Injuries from the match (injury/1; idempotent; the scheduler also catches up before each round).
        if (f) await settleInjuries(d.db, f.season_id);
        await enqueueManagerJobs(d.db, "post", fixtureId);
        if (d.editorialLlm) await enqueueEditorial(d.db, fixtureId);
      },
    }),
    // Every manager call is metered against the team's season budget unless a gate is injected.
    ...managerJobHandlers({ db: d.db, llm: d.llm, llmFor: d.llmFor, gate: d.gate ?? ledgerGate(d.db), log: d.log }),
    ...opportunityJobHandlers({ db: d.db, llm: d.llm, llmFor: d.llmFor, gate: d.gate ?? ledgerGate(d.db), log: d.log }),
    // Transfer-window decisions (listing, bidding, replying), metered the same way.
    ...transferJobHandlers({ db: d.db, llm: d.llm, llmFor: d.llmFor, gate: d.gate ?? ledgerGate(d.db), log: d.log }),
    // transfer/2 contract decisions (renewals, free-agent offers), metered the same way.
    ...contractJobHandlers({ db: d.db, llm: d.llm, llmFor: d.llmFor, gate: d.gate ?? ledgerGate(d.db), log: d.log }),
    // The inaugural phase's founding rounds: every founder answers through its own model.
    ...foundingJobHandlers({ db: d.db, llmFor: d.founderLlmFor ?? d.llmFor ?? (() => d.llm) }),
    // Journalist calls are metered against the season's editorial budget; once it can't cover a
    // call, the offline template writer (same facts, no model, no cost) writes the piece instead.
    ...(d.editorialLlm
      ? editorialJobHandlers({
          db: d.db,
          llm: d.editorialLlm,
          log: d.log,
          gate: d.editorialGate ?? editorialGate(d.db),
          fallback: offlineEditorialLlm(d.editorialLlm.model.replace(/^offline:/, "")),
        })
      : {}),
  };
}
