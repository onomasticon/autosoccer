/**
 * What a speaker can know (social/1): official facts from before a moment, never later ones. A post
 * about a match is written from that match's facts once it has finished; a post looking ahead to an
 * unplayed fixture gets that fixture's pre-match facts (as of its kickoff), never its result.
 */
import type { EditorialFacts } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { matchFacts, prematchFacts } from "../editorial/facts.ts";

export interface Knowledge {
  facts: EditorialFacts;
  /** Fixture fact ids of fixtures that hadn't finished by `asOf` (predictions only). */
  upcoming: string[];
  /** Fixtures that had finished by `asOf`, with their match. */
  played: Array<{ fixtureId: string; matchId: string }>;
}

export async function knowledgeFor(db: Db, fixtureIds: string[], asOf: Date): Promise<Knowledge> {
  const parts: EditorialFacts[] = [];
  const upcoming: string[] = [];
  const played: Knowledge["played"] = [];
  for (const fixtureId of fixtureIds) {
    const [m] = await db<{ id: string }[]>`
      select id from matches where fixture_id = ${fixtureId} and status = 'completed' and completed_at <= ${asOf}`;
    if (m) {
      parts.push(await matchFacts(db, m.id));
      played.push({ fixtureId, matchId: m.id });
    } else {
      const pre = await prematchFacts(db, fixtureId);
      parts.push(pre);
      upcoming.push(...pre.facts.filter((f) => f.kind === "fixture").map((f) => f.id));
    }
  }
  const first = parts.find((p) => p.match) ?? parts[0];
  if (!first) throw new Error("knowledge needs at least one fixture");
  const byId = new Map(parts.flatMap((p) => p.facts).map((f) => [f.id, f]));
  const facts = [...byId.values()];
  return { facts: { ...first, facts }, upcoming, played };
}
