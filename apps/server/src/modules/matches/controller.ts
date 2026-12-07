/**
 * Which tactical controller a season's matches play on. Controller 3.1 (the keeper that defends
 * shots from any distance) starts at `seasons.controller_from_round`; earlier rounds, and seasons
 * without one, play 3.0. A switch only ever applies to rounds nobody has started: a released,
 * playing or played round keeps the controller it was released on, so every recorded match replays
 * as it was played.
 */
import type { Db } from "@autosoccer/db";

export interface ControllerSwitch {
  fromRound: number;
  /** The season's earlier setting (null: 3.0 throughout). */
  was: number | null;
}

export async function switchController(
  db: Db,
  seasonId: string,
  fromRound: number,
  opts: { dryRun?: boolean } = {},
): Promise<ControllerSwitch> {
  if (!Number.isInteger(fromRound) || fromRound < 1) throw new Error("fromRound must be a round number (1 or more)");
  return db.begin(async (tx) => {
    const [s] = await tx<{ controller_from_round: number | null; rounds: number | null }[]>`
      select s.controller_from_round, (select max(round)::int from fixtures where season_id = s.id) as rounds
      from seasons s where s.id = ${seasonId} for update`;
    if (!s) throw new Error("no such season");
    if (s.rounds !== null && fromRound > s.rounds) throw new Error(`the season has only ${s.rounds} rounds`);
    // Every round from the switch on, and every round the old setting put on 3.1, must be untouched.
    const first = Math.min(fromRound, s.controller_from_round ?? fromRound);
    const [started] = await tx<{ round: number }[]>`
      select min(round)::int as round from fixtures
      where season_id = ${seasonId} and round >= ${first} and status <> 'scheduled'`;
    if (started?.round != null)
      throw new Error(`round ${started.round} has already been released; switch from a later round`);
    if (!opts.dryRun) await tx`update seasons set controller_from_round = ${fromRound} where id = ${seasonId}`;
    return { fromRound, was: s.controller_from_round };
  }) as Promise<ControllerSwitch>;
}
