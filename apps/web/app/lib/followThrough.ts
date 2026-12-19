import type { DugoutDecision } from "@autosoccer/contracts";

/**
 * A manager's stated plan beside what it then deployed (#139). Only the two records are put side by
 * side: whether the plan was "followed", or worked, is never claimed. A plan stated as a condition
 * ("if they press high, …") is labelled conditional, because whether the condition held isn't checked.
 */
export interface FollowThrough {
  /** What the manager said after its previous match (AI-written). */
  said: string;
  /** Said as a condition on the next opponent or the match ("If…", "Against…"). */
  conditional: boolean;
  kind: "changed" | "unchanged" | "fallback" | "pending";
  /** What the record shows it did, in plain words. */
  did: string;
}

const CONDITION = /^\s*(if|when|whenever|unless|should|against|versus|vs\.?)\b/i;

export function isConditional(text: string): boolean {
  return text.split(/(?<=[.!?])\s+/).some((s) => CONDITION.test(s));
}

const FALLBACK: Partial<Record<DugoutDecision["status"], string>> = {
  skipped_budget: "No decision: the compute budget was spent, so the last valid setup played.",
  rejected: "No decision: the proposal failed validation, so the last valid setup played.",
  failed: "No decision: the run didn't complete, so the last valid setup played.",
};

export function followThrough(
  said: string | null | undefined,
  d: Pick<DugoutDecision, "status" | "changes" | "lineupIn" | "lineupOut" | "revisionVersion" | "failure"> | null,
): FollowThrough | null {
  if (!said || !d || d.status === "opening") return null;
  const conditional = isConditional(said);
  const v = d.revisionVersion ? ` (v${d.revisionVersion})` : "";
  if (d.status === "pending")
    return { said, conditional, kind: "pending", did: "The decision for this match is still to come." };
  if (d.status === "failed" && d.failure === "service")
    return {
      said,
      conditional,
      kind: "fallback",
      did: `No decision: the AI service failed, so the last setup it chose played${v}.`,
    };
  const fallback = FALLBACK[d.status];
  if (fallback) return { said, conditional, kind: "fallback", did: fallback };
  const changes = d.changes.map((c) => `${c.label} ${c.from} → ${c.to}`);
  const people = [
    d.lineupIn.length ? `in: ${d.lineupIn.map((p) => p.name).join(", ")}` : "",
    d.lineupOut.length ? `out: ${d.lineupOut.map((p) => p.name).join(", ")}` : "",
  ].filter(Boolean);
  if (!changes.length && !people.length)
    return { said, conditional, kind: "unchanged", did: `Kept the same setup and line-up${v}.` };
  const parts = [changes.length ? `changed ${changes.join("; ")}` : "kept the same tactics", ...people];
  const sentence = parts.join("; ");
  return { said, conditional, kind: "changed", did: `${sentence[0]!.toUpperCase()}${sentence.slice(1)}${v}.` };
}
