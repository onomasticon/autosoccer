import type { FixtureStory, FixturesResponse } from "@autosoccer/contracts";
import { useEffect } from "react";
import { StoryCard } from "../components/FixtureStory";
import { FixtureCard } from "../components/MatchScoreCard";
import { RouteError } from "../components/RouteError";
import { SeasonPaused } from "../components/SeasonPaused";
import { SectionHeader } from "../components/SectionHeader";
import { EmptyState } from "../components/States";
import { apiMaybe, apiOr404, seasonSlugFrom } from "../lib/api.server";
import { divisionName } from "../lib/divisions";
import { formatDate } from "../lib/format";
import { seo } from "../lib/seo";
import type { Route } from "./+types/fixtures";

export async function loader({ request }: Route.LoaderArgs) {
  const data = await apiOr404<FixturesResponse>(`/api/v1/seasons/${await seasonSlugFrom(request)}/fixtures`);
  // Why the next round matters: the story of each of its fixtures (facts known before kickoff).
  const next = data.rounds.find((r) => r.fixtures.some((f) => f.status !== "completed"));
  const stories: Record<string, FixtureStory> = {};
  for (const f of next?.fixtures ?? []) {
    const s = await apiMaybe<FixtureStory>(`/api/v1/fixtures/${encodeURIComponent(f.id)}/story`);
    if (s) stories[f.id] = s;
  }
  return { ...data, nextRound: next?.round ?? null, focusRound: focusRound(data.rounds), stories };
}

/**
 * The round the page opens at: one being played, else the latest with results (the next round
 * follows straight below it), else round 1 before a ball is kicked. Null when that's the top anyway.
 */
export function focusRound(rounds: FixturesResponse["rounds"]): number | null {
  const started = (f: FixturesResponse["rounds"][number]["fixtures"][number]) =>
    f.status !== "scheduled" && f.status !== "ready";
  const live = rounds.find((r) => r.fixtures.some(started) && !r.fixtures.every((f) => f.status === "completed"));
  const played = rounds.filter((r) => r.fixtures.some(started)).at(-1);
  const round = (live ?? played)?.round ?? null;
  return round === rounds[0]?.round ? null : round;
}

export const meta: Route.MetaFunction = ({ data }) =>
  seo(
    data ? `${data.season.name} fixtures & results` : "Fixtures",
    "Every fixture and result of the season, round by round, with links to each match centre.",
  );

export default function Fixtures({ loaderData }: Route.ComponentProps) {
  const { season, rounds, nextRound, focusRound: focus, stories } = loaderData;
  // Open at the current round unless the address already names one (#round-3). Focus moves to the
  // round's heading too, as following a #round link would: screen readers hear where they are, and
  // Tab continues from there rather than from wherever the scroll left the page.
  useEffect(() => {
    if (!focus || window.location.hash) return;
    const heading = document.getElementById(`round-${focus}`);
    heading?.scrollIntoView({ block: "start" });
    heading?.focus({ preventScroll: true });
  }, [focus]);
  const played = rounds.flatMap((r) => r.fixtures).filter((f) => f.status === "completed").length;
  const total = rounds.flatMap((r) => r.fixtures).length;
  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <SectionHeader as="h1" banner eyebrow={`${season.name} · ${played}/${total} played`} title="Fixtures & results" />
      <SeasonPaused season={season} />
      {rounds.length > 1 && (
        <nav aria-label="Rounds" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
          {rounds.map((r) => (
            <a
              key={r.round}
              href={`#round-${r.round}`}
              aria-current={r.round === (focus ?? rounds[0]?.round) ? "true" : undefined}
              className="tabular shrink-0 rounded-md px-2.5 py-1.5 text-sm font-semibold text-muted-text hover:bg-lavender hover:text-ink aria-[current]:bg-violet aria-[current]:text-white"
            >
              R{r.round}
            </a>
          ))}
        </nav>
      )}
      {!rounds.length && (
        <EmptyState title="No fixtures yet">The calendar appears once the season is scheduled.</EmptyState>
      )}
      {rounds.map((r) => (
        <section key={r.round} aria-labelledby={`round-${r.round}`}>
          <div className="mb-3 flex items-baseline justify-between">
            <h2
              id={`round-${r.round}`}
              tabIndex={-1}
              data-landing={r.round === focus ? "" : undefined}
              className="scroll-mt-24 font-display text-2xl font-extrabold uppercase italic focus:outline-none"
            >
              Round {r.round}
            </h2>
            <span className="text-sm text-muted-text">
              {formatDate(r.fixtures[0]?.scheduledAt ?? null, { weekday: true })}
            </span>
          </div>
          {byDivision(r.fixtures).map(([division, fixtures]) => (
            <div key={division ?? 0} className="grid gap-2 [&+&]:mt-4">
              {division !== null && (
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted-text">{divisionName(division)}</h3>
              )}
              {fixtures.map((f) => (
                <div key={f.id} className="grid gap-2">
                  <FixtureCard fixture={f} />
                  {r.round === nextRound && stories[f.id] && (
                    <StoryCard
                      story={stories[f.id]!}
                      mode="before"
                      max={3}
                      headingId={`story-${f.id}`}
                      as="h3"
                      linkMatchday
                    />
                  )}
                </div>
              ))}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

/** A round's fixtures by division (divisions/1), top division first; one group when the season isn't divided. */
function byDivision<T extends { division?: number | null }>(fixtures: T[]): Array<[number | null, T[]]> {
  const keys = [...new Set(fixtures.map((f) => f.division ?? null))].sort((a, b) => (a ?? 0) - (b ?? 0));
  return keys.map((k) => [k, fixtures.filter((f) => (f.division ?? null) === k)]);
}

export function ErrorBoundary() {
  return <RouteError what="Fixtures" />;
}
