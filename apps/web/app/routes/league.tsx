import type { LeagueCastResponse, LeagueDetailResponse } from "@autosoccer/contracts";
import { Link } from "react-router";
import { LeagueOfficials } from "../components/ClubStaff";
import { LeagueFounding } from "../components/LeagueFounding";
import { RouteError } from "../components/RouteError";
import { SectionHeader } from "../components/SectionHeader";
import { EmptyState } from "../components/States";
import { apiMaybe, apiOr404 } from "../lib/api.server";
import { seo } from "../lib/seo";
import type { Route } from "./+types/league";
import { SeasonCard } from "./history";
import { leagueStatus } from "./leagues";

export async function loader({ params }: Route.LoaderArgs) {
  const [detail, cast] = await Promise.all([
    apiOr404<LeagueDetailResponse>(`/api/v1/leagues/${encodeURIComponent(params.slug)}`),
    apiMaybe<LeagueCastResponse>(`/api/v1/leagues/${encodeURIComponent(params.slug)}/cast`),
  ]);
  return { ...detail, cast };
}

export const meta: Route.MetaFunction = ({ data }) =>
  seo(data?.league.name ?? "League", data ? `${data.league.name}: every season, champion and top scorer.` : "");

export default function LeaguePage({ loaderData }: Route.ComponentProps) {
  const { league, seasons, founding, cast } = loaderData;
  // Seasons come newest first; the inaugural season is the oldest.
  const first = seasons.at(-1);
  const latest = seasons[0];
  const s = leagueStatus(league);
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <SectionHeader as="h1" banner eyebrow={s.label} title={league.name} />
      {league.status === "archived" && (
        <p className="card-surface p-4 text-sm" role="note">
          <span className="font-semibold">Archived history.</span> This league has finished. Its results, tables,
          players, articles and replays are kept exactly as they were, and nothing here changes any more. Old links
          still work.
        </p>
      )}
      {league.description && <p className="text-sm">{league.description}</p>}
      {founding && (
        <LeagueFounding founding={founding} marketHref={first ? `/seasons/${first.season.slug}/market` : null} />
      )}
      {founding && latest && (
        <p className="text-sm">
          <Link
            to={`/seasons/${latest.season.slug}/market`}
            className="font-semibold underline underline-offset-4 hover:text-violet-deep"
          >
            {latest.season.name} player market
          </Link>
          : contracts, free agents, releases and any forced auctions.
        </p>
      )}
      <p className="text-sm">
        <Link to="/leagues" className="font-semibold underline underline-offset-4 hover:text-violet-deep">
          All leagues
        </Link>
      </p>
      {!seasons.length ? (
        <EmptyState title="No seasons yet" />
      ) : (
        <ol className="grid gap-4" aria-label={`${league.name} seasons, newest first`}>
          {seasons.map((x) => (
            <SeasonCard key={x.season.id} s={x} />
          ))}
        </ol>
      )}
      {cast && cast.officials.length > 0 && (
        <section aria-labelledby="officials">
          <SectionHeader
            id="officials"
            title="Officials and agents"
            meta="The rules decide"
          />
          <LeagueOfficials data={cast} />
        </section>
      )}
    </div>
  );
}

export function ErrorBoundary() {
  return <RouteError what="League" />;
}
