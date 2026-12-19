import { formatCredits, type PlayerProfileResponse } from "@autosoccer/contracts";
import { Link } from "react-router";
import { formatDate } from "../lib/format";

type Origin = NonNullable<PlayerProfileResponse["origin"]>;

/** "Signed by Vesper Bay in the Season 1 recruitment, 3 years at Ȼ1.1m a season." */
export function originLine(o: Origin, name: string): string {
  const terms = `${o.years} year${o.years === 1 ? "" : "s"} at ${formatCredits(o.wagePerSeason)} a season`;
  switch (o.via) {
    case "signed":
      return `${name} signed for ${o.team.name} in the ${o.season.name} recruitment: ${terms}.`;
    case "safety_net":
      return `${name} was assigned to ${o.team.name} by the league's safety net in ${o.season.name}, when the club hadn't filled its squad: ${terms}.`;
    case "free_agent":
      return `${name} joined ${o.team.name} as a free agent in ${o.season.name}: ${terms}.`;
    case "transfer":
      return `${name} joined ${o.team.name} on a transfer in ${o.season.name}: ${terms}.`;
  }
}

/** How the player came into the league: the dated signing, the manager's reason and the first goal. */
export function PlayerOrigin({ origin: o, name }: { origin: Origin; name: string }) {
  return (
    <div className="card-surface space-y-2 p-5 text-sm" data-testid="player-origin">
      <p>
        {originLine(o, name)} <span className="text-muted-text">({formatDate(o.at)})</span>
      </p>
      {o.reason ? (
        <blockquote className="border-l-4 border-dashed border-violet pl-3">
          <p className="text-xs text-muted-text">
            {o.team.name}'s AI manager, their stated reason (AI-written, unverified):
          </p>
          <p className="italic">“{o.reason}”</p>
        </blockquote>
      ) : (
        o.via !== "safety_net" && <p className="text-muted-text">No reason was recorded with the offer.</p>
      )}
      <p className="flex flex-wrap gap-x-4">
        {o.firstGoal ? (
          <Link
            to={`/matches/${o.firstGoal.matchId}`}
            className="font-semibold text-violet-deep underline-offset-4 hover:underline"
          >
            First goal for {o.team.name}: {o.firstGoal.season}, round {o.firstGoal.round} v {o.firstGoal.opponent}{" "}
            <span aria-hidden>→</span>
          </Link>
        ) : (
          <span className="text-muted-text">No goal for {o.team.name} yet.</span>
        )}
        <Link to={`/seasons/${o.season.slug}/market`} className="font-semibold underline-offset-4 hover:underline">
          {o.season.name} market
        </Link>
      </p>
    </div>
  );
}
