import type { Season } from "@autosoccer/contracts";
import { formatDate } from "../lib/format";

/** The league paused this season (pause/1): why, since when, and what that means for kick-off times. */
export function SeasonPaused({ season }: { season: Pick<Season, "name" | "paused"> }) {
  if (!season.paused) return null;
  return (
    <div role="status" className="card-surface border-l-4 border-yellow p-4 text-sm" data-testid="season-paused">
      <p className="font-semibold">
        {season.name} is paused by the league, since {formatDate(season.paused.since)}.
      </p>
      {season.paused.reason && <p className="mt-1">Reason: {season.paused.reason}</p>}
      <p className="mt-1 text-muted-text">
        Nothing new kicks off until it resumes. Kick-off times shown are from before the pause; when the season resumes,
        every unplayed match and market deadline moves later by the time it was paused.
      </p>
    </div>
  );
}
