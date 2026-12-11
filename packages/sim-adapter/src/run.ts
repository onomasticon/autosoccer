import { gzipSync } from "node:zlib";
import { MatchRequest, type MatchResult, type TeamMatchStats } from "@autosoccer/contracts";
import { runSeriesMatch } from "@autosoccer/match-runner";
import { BALL_CONTROL, type ConfigOverrides, ELEVEN_A_SIDE, makeConfig, SEVEN_A_SIDE } from "@autosoccer/sim-core";
import { canonicalJson, sha256 } from "./canonical.ts";
import { controllerSource, type ParamsResolver } from "./controllers/index.ts";
import { officialEvents } from "./events.ts";
import type { ReplayStore } from "./replay-store.ts";
import { resolveTactics } from "./tactics.ts";
import { isSupportedSimPin, VERSIONS } from "./version.ts";

export class SimVersionMismatchError extends Error {}

export interface RunMatchOptions {
  store: ReplayStore;
  /** Maps a tactical deployment's config to controller params. Defaults to the tactics/1 mapping. */
  resolveParams?: ParamsResolver;
}

export interface RunMatchOutput {
  result: MatchResult;
  /** Canonical request that was executed (after schema defaults). */
  request: MatchRequest;
}

/** Hash identifying a request: identical requests must yield identical results. */
export function requestHash(request: MatchRequest): string {
  return sha256(canonicalJson(MatchRequest.parse(request)));
}

const round = (n: number, dp = 4) => Math.round(n * 10 ** dp) / 10 ** dp;
const roundStats = (s: TeamMatchStats): TeamMatchStats =>
  Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Number.isInteger(v) ? v : round(v)])) as TeamMatchStats;

/**
 * Plays one official match: MatchRequest → simulator (sandboxed controllers,
 * per-tick invariants, verified replay) → MatchResult. Pure in (request, sim
 * version): the same request always gives the same score, events and final hash.
 */
export async function runMatch(input: MatchRequest, opts: RunMatchOptions): Promise<RunMatchOutput> {
  const request = MatchRequest.parse(input);
  if (!isSupportedSimPin(request)) {
    throw new SimVersionMismatchError(
      `request pins sim ${request.simVersion}${request.config.ballControl ? " with ball control" : ""}, adapter is built for ${VERSIONS.simCommit.slice(0, 7)}`,
    );
  }
  const size = request.config.playersPerTeam ?? 5;
  const control = request.config.ballControl === true;
  const revision = request.config.controller;
  // Player attributes, by simulator ID: starters are in slot order, home is blue.
  const rated = Object.fromEntries(
    (["blue", "red"] as const).flatMap((team) =>
      (team === "blue" ? request.home : request.away).starters.flatMap((s, i) =>
        s.attributes ? [[`${team}-${i + 1}`, s.attributes]] : [],
      ),
    ),
  );
  const config: ConfigOverrides = {
    ...(size === 11 ? ELEVEN_A_SIDE : size === 7 ? SEVEN_A_SIDE : {}),
    ...(control ? BALL_CONTROL : {}),
    ...(Object.keys(rated).length ? { players: rated } : {}),
    ...(request.config.halfDurationSec ? { halfDurationSec: request.config.halfDurationSec } : {}),
  };
  const simConfig = makeConfig(config);
  const label = (t: typeof request.home, side: string) => `${t.name} (${side}, ${t.tacticalRevisionId ?? "default"})`;

  const { summary, replay } = await runSeriesMatch(request.seed, {
    blue: {
      label: label(request.home, "home"),
      source: controllerSource(request.home.deployment, opts.resolveParams ?? resolveTactics, size, control, revision),
    },
    red: {
      label: label(request.away, "away"),
      source: controllerSource(request.away.deployment, opts.resolveParams ?? resolveTactics, size, control, revision),
    },
    config,
    replayEvery: 1,
    determinismEvery: 0,
    checkInvariants: true,
  });
  if (!replay) throw new Error("simulator did not produce a replay");
  if (!summary.finished) throw new Error(`match did not reach full time (stopped at tick ${summary.ticks})`);

  const ids = new Map<string, string>();
  for (const [i, s] of request.home.starters.entries()) ids.set(`blue-${i + 1}`, s.playerId);
  for (const [i, s] of request.away.starters.entries()) ids.set(`red-${i + 1}`, s.playerId);
  const playerIdOf = (simId: string) => {
    const id = ids.get(simId);
    if (!id) throw new Error(`unknown simulator player ${simId}`);
    return id;
  };

  const hash = requestHash(request);
  const bytes = gzipSync(JSON.stringify(replay), { level: 9 });
  const uri = await opts.store.put(`${request.fixtureId}/${hash.slice(0, 16)}.replay.json.gz`, bytes);

  const result: MatchResult = {
    contract: "match-result/1",
    fixtureId: request.fixtureId,
    seed: request.seed,
    versions: VERSIONS,
    requestHash: hash,
    finalHash: summary.hash,
    score: { home: summary.score.blue, away: summary.score.red },
    events: officialEvents(replay.events, simConfig, playerIdOf),
    stats: { home: roundStats(summary.profile.blue), away: roundStats(summary.profile.red) },
    ticks: summary.ticks,
    replay: { uri, sha256: sha256(bytes), byteSize: bytes.byteLength, verified: summary.replayVerified === true },
    diagnostics: {
      controllerFailures: summary.failures,
      invariantViolations: summary.invariantViolations,
      wallMs: Math.round(summary.wallMs),
    },
  };
  return { result, request };
}
