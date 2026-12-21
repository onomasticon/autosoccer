/** Round shows (show/1, #205): wiring for the worker. */
import type { Db } from "@autosoccer/db";
import type { ReplayStore } from "@autosoccer/sim-adapter";
import { showsGate } from "../ledger/service.ts";
import { llmForModel } from "../models/gateway.ts";
import { STORY_MODEL } from "../social/model-writer.ts";
import { openAiSpeech } from "../social/speech.ts";
import type { ProduceDeps } from "./produce.ts";

export { ACTIVE_PROGRAMMES, reconcileShows, SHOW_JOB, showJobHandler } from "./reconcile.ts";
export { showRoutes } from "./routes.ts";

/** The shows' writer and voice follow the voices' settings (STORY_WRITER, STORY_SPEECH). */
export function showsFor(
  db: Db,
  store: ReplayStore | null,
  config: { STORY_WRITER?: "openai" | "offline"; STORY_SPEECH?: "on" | "off" },
  env: Record<string, string | undefined> = process.env,
): ProduceDeps {
  const key = env.OPENAI_API_KEY;
  const writer = (config.STORY_WRITER ?? (key ? "openai" : "offline")) === "openai" && key;
  const speech = (config.STORY_SPEECH ?? (key ? "on" : "off")) === "on" && key;
  return {
    db,
    store,
    llm: writer ? llmForModel(STORY_MODEL, env) : null,
    speak: speech ? openAiSpeech(key) : null,
    gate: showsGate(db),
  };
}
