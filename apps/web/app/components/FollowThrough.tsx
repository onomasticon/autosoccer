import type { DugoutDecision } from "@autosoccer/contracts";
import { Link } from "react-router";
import { followThrough } from "../lib/followThrough";

const KIND_LABEL = {
  changed: "Changed",
  unchanged: "Unchanged",
  fallback: "No decision",
  pending: "Still to decide",
} as const;

/**
 * "After R9 they said … / For R10 the record shows …": the manager's stated plan beside the decision
 * it then made, with links to both matches. Two records side by side, no verdict on either.
 */
export function FollowThroughBlock({
  previous,
  decision,
  round,
  matchId,
}: {
  previous: { round: number; matchId: string | null; lesson: string } | null | undefined;
  decision: DugoutDecision | null;
  /** This match's round and, once played, its match (for the record and replay). */
  round: number;
  matchId?: string | null;
}) {
  const f = followThrough(previous?.lesson, decision);
  if (!f || !previous) return null;
  return (
    <div className="rounded-lg border border-line bg-panel p-3 text-sm" data-testid="follow-through">
      <p className="text-xs font-bold uppercase tracking-wider text-muted-text">Plan and follow-through</p>
      <p className="mt-1">
        <span className="font-semibold">
          After{" "}
          {previous.matchId ? (
            <Link to={`/matches/${previous.matchId}`} className="underline-offset-4 hover:underline">
              R{previous.round}
            </Link>
          ) : (
            `R${previous.round}`
          )}{" "}
          they said{f.conditional ? " (a conditional plan)" : ""}:
        </span>{" "}
        <span className="italic">“{f.said}”</span>
      </p>
      <p className="mt-1">
        <span className="mr-1.5 rounded bg-lavender px-1.5 py-0.5 text-xs font-bold">{KIND_LABEL[f.kind]}</span>
        <span className="font-semibold">For R{round} the record shows:</span> {f.did}
        {matchId && (
          <>
            {" "}
            <Link
              to={`/matches/${matchId}`}
              className="font-semibold text-violet-deep underline-offset-4 hover:underline"
            >
              Match record and replay
            </Link>
          </>
        )}
      </p>
      {f.conditional && f.kind !== "pending" && (
        <p className="mt-1 text-xs text-muted-text">Whether the condition applied to this match isn't checked here.</p>
      )}
    </div>
  );
}
