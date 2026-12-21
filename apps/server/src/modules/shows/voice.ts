/**
 * Speech for a show's lines (show/1, speech/1's voice). Lines are voiced in priority order until the
 * episode's speech allowance runs out; the rest stay captioned. Each line is voiced once (keyed by
 * its text), and audio whose transcript strays from the line is discarded. Charged to the season's
 * shows account.
 */
import { createHash } from "node:crypto";
import type { Db } from "@autosoccer/db";
import type { ReplayStore } from "@autosoccer/sim-adapter";
import type { EditorialGate } from "../ledger/service.ts";
import {
  AUDIO_TOKENS_PER_SECOND,
  MIN_MATCH,
  SPEECH_MODEL,
  type SpeechClient,
  speechCost,
  transcriptMatch,
} from "../social/speech.ts";
import type { Line } from "./rundown.ts";

export interface Voiced {
  uri: string;
  durationSec: number;
}

/** What a line sounds like read aloud: scores read as words, not dashes. */
export const spoken = (text: string) => text.replace(/(\d)\s*[–—-]\s*(\d)/g, "$1 to $2");

export const lineCost = (text: string) => {
  const words = text.split(/\s+/).filter(Boolean).length;
  return speechCost({
    textIn: Math.ceil(text.length / 3) + 150,
    textOut: Math.ceil(words * 1.6),
    audioOut: Math.ceil((words / 2.5) * AUDIO_TOKENS_PER_SECOND * 1.4),
  });
};

export async function voiceLines(
  deps: { db: Db; store: ReplayStore; speak: SpeechClient; gate: EditorialGate },
  opts: {
    slug: string;
    seasonId: string;
    agentId: string;
    lines: Line[];
    voiceOf: (speaker: string) => { voice: string; instructions: string };
    capMicroUsd: number;
  },
): Promise<{ voiced: Map<string, Voiced>; costMicroUsd: number; skipped: number }> {
  const { db, store, speak, gate } = deps;
  const voiced = new Map<string, Voiced>();
  let spent = 0;
  let skipped = 0;
  type Outcome = "voiced" | "mismatch" | "budget" | "failed";
  /** Voices one line under one key (once: a key that succeeded or failed is never paid for again). */
  const attempt = async (l: Line, script: string, key: string): Promise<Outcome> => {
    await db`insert into agent_runs (agent_kind, agent_id, purpose, season_id, idempotency_key, status)
      values ('show', ${opts.agentId}, 'speech', ${opts.seasonId}, ${key}, 'queued') on conflict (idempotency_key) do nothing`;
    const [run] = await db<{ id: string; status: string; output: Voiced | null; error: string | null }[]>`
      update agent_runs set attempt = attempt + 1, started_at = coalesce(started_at, now()),
        status = case when status in ('succeeded', 'failed', 'skipped_budget') then status else 'running' end
      where idempotency_key = ${key} returning id, status, output, error`;
    if (run!.status === "succeeded" && run!.output) {
      voiced.set(l.id, run!.output);
      return "voiced";
    }
    if (run!.status === "failed") return run!.error?.startsWith("transcript") ? "mismatch" : "failed";
    const estimate = lineCost(script);
    if (
      spent + estimate > opts.capMicroUsd ||
      !(await gate.reserve({ seasonId: opts.seasonId, runId: run!.id, estimateMicroUsd: estimate }))
    ) {
      await db`update agent_runs set status = 'queued', finished_at = null where id = ${run!.id}`;
      return "budget";
    }
    const { voice, instructions } = opts.voiceOf(l.speaker);
    try {
      const reply = await speak({ voice, instructions, script });
      const cost = speechCost(reply.usage);
      spent += cost;
      await gate.settle({
        seasonId: opts.seasonId,
        runId: run!.id,
        costMicroUsd: cost,
        provider: "openai",
        model: SPEECH_MODEL.apiModelId,
        inputTokens: reply.usage.textIn,
        outputTokens: reply.usage.textOut + reply.usage.audioOut,
      });
      const match = transcriptMatch(script, reply.transcript);
      if (match < MIN_MATCH) {
        await db`update agent_runs set status = 'failed', cost_micro_usd = ${cost}, error = ${`transcript matched ${match.toFixed(3)}`}, finished_at = now() where id = ${run!.id}`;
        return "mismatch";
      }
      // A storage-safe name per take (keys carry colons, which object stores refuse).
      const file = createHash("sha256").update(key).digest("hex").slice(0, 16);
      const uri = await store.put(`shows/${opts.slug}/${l.id}-${file}.mp3`, reply.audio);
      const out: Voiced = { uri, durationSec: Math.max(0.6, reply.usage.audioOut / AUDIO_TOKENS_PER_SECOND) };
      await db`update agent_runs set status = 'succeeded', provider = 'openai', model = ${SPEECH_MODEL.apiModelId}, output = ${db.json(out as never)},
          cost_micro_usd = ${cost}, finished_at = now() where id = ${run!.id}`;
      voiced.set(l.id, out);
      return "voiced";
    } catch (e) {
      await gate.release({ seasonId: opts.seasonId, runId: run!.id });
      await db`update agent_runs set status = 'failed', error = ${(e as Error).message.slice(0, 200)}, finished_at = now() where id = ${run!.id}`;
      return "failed";
    }
  };
  const order = [...opts.lines].sort((a, b) => a.priority - b.priority);
  for (const l of order) {
    const script = spoken(l.text);
    const key = `show/1:speech:${opts.slug}:${l.id}:${createHash("sha256").update(script).digest("hex").slice(0, 12)}`;
    let out = await attempt(l, script, key);
    // The voice strayed from the script: one more take under its own key.
    if (out === "mismatch") out = await attempt(l, script, `${key}:take-2`);
    if (out === "budget") skipped++;
  }
  return { voiced, costMicroUsd: spent, skipped };
}
