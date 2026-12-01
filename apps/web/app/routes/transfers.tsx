import type {
  LeagueListResponse,
  SeasonListResponse,
  SeasonMarketResponse,
  StandingsResponse,
  TransferWindowResponse,
} from "@autosoccer/contracts";
import { FilterTabs } from "../components/FilterTabs";
import { RouteError } from "../components/RouteError";
import { SeasonMarket } from "../components/SeasonMarket";
import { SectionHeader } from "../components/SectionHeader";
import { EmptyState } from "../components/States";
import { TransferWindow } from "../components/TransferWindow";
import { apiMaybe, apiOr404 } from "../lib/api.server";
import { seo } from "../lib/seo";
import type { Route } from "./+types/transfers";

/**
 * The transfers of a league's season: the player market (transfer/2: recruitment, contracts, free
 * agency, forced auctions) for a league that has one, and the transfer window (fees between clubs:
 * transfer/1, or transfer/2's fee window with refusals and counter-offers) when the season has one.
 * The current league's newest season by default; earlier leagues and seasons by filter.
 */
export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const leagues = (await apiMaybe<LeagueListResponse>("/api/v1/leagues"))?.items ?? [];
  const fallback = leagues.find((l) => l.isDefault)?.slug ?? null;
  const league = leagues.some((l) => l.slug === url.searchParams.get("league"))
    ? url.searchParams.get("league")
    : fallback;
  const seasons = (await apiOr404<SeasonListResponse>(`/api/v1/seasons${league ? `?league=${league}` : ""}`)).items;
  const season = seasons.find((s) => s.season.slug === url.searchParams.get("season"))?.season ?? seasons[0]?.season;
  if (!season)
    return {
      leagues,
      league,
      seasons,
      season: null,
      market: null,
      window: null,
      midseason: null,
      divisions: [],
      division: null,
    };
  const fees = (kind: "preseason" | "midseason") =>
    apiMaybe<TransferWindowResponse>(`/api/v1/transfers?season=${encodeURIComponent(season.slug)}&kind=${kind}`);
  const [market, standings, pre, mid] = await Promise.all([
    apiMaybe<SeasonMarketResponse>(`/api/v1/seasons/${season.slug}/market`),
    apiMaybe<StandingsResponse>(`/api/v1/seasons/${season.slug}/standings`),
    fees("preseason"),
    fees("midseason"),
  ]);
  const hasMarket = !!market && (market.windows.length > 0 || market.auctions.length > 0);
  const window = pre?.window ? pre : null;
  const midseason = mid?.window ? mid : null;
  // A divided season: each club's division, to filter the moves by.
  const divisions = (standings?.divisions ?? []).map((d) => ({
    division: d.division,
    name: d.name,
    teams: (standings?.rows ?? []).filter((r) => r.division === d.division).map((r) => r.team.id),
  }));
  const d = Number(url.searchParams.get("division"));
  const division = divisions.some((x) => x.division === d) ? d : null;
  return {
    leagues,
    league,
    seasons,
    season,
    market: hasMarket ? market : null,
    window,
    midseason,
    divisions,
    division,
  };
}

export const meta: Route.MetaFunction = ({ data }) =>
  seo(
    data?.season ? `${data.season.name} transfers` : "Transfers",
    "Who signed, renewed, left and was sold, with each AI manager's stated reasons.",
  );

/** A transfer window's bids limited to the clubs of one division (the buying or the selling club). */
export function bidsInDivision(data: TransferWindowResponse, teams: string[]): TransferWindowResponse {
  const ids = new Set(teams);
  return {
    ...data,
    bids: data.bids.filter((b) => ids.has(b.seller.id) || ids.has(b.buyer.id)),
    listings: data.listings.filter((l) => ids.has(l.team.id)),
  };
}

/** A market's moves and auctions limited to the clubs of one division (the club a player joined, or left). */
export function inDivision(market: SeasonMarketResponse, teams: string[]): SeasonMarketResponse {
  const ids = new Set(teams);
  return {
    ...market,
    moves: market.moves.filter((m) => ids.has(m.team.id)),
    auctions: market.auctions.filter((a) => ids.has(a.seller.id) || (a.buyer && ids.has(a.buyer.id))),
  };
}

export default function Transfers({ loaderData }: Route.ComponentProps) {
  const { leagues, league, seasons, season, market, window, midseason, divisions, division } = loaderData;
  const sections = (market ? 1 : 0) + (window ? 1 : 0) + (midseason ? 1 : 0);
  const current = leagues.find((l) => l.slug === league);
  const at = (params: Record<string, string | number | null>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined) q.set(k, String(v));
    const s = q.toString();
    return `/transfers${s ? `?${s}` : ""}`;
  };
  const leagueParam = current?.isDefault ? null : league;
  const seasonParam = season && seasons[0]?.season.slug !== season.slug ? season.slug : null;
  const shown = division ? divisions.find((d) => d.division === division) : null;
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <SectionHeader
        as="h1"
        banner
        eyebrow={season ? `${current?.name ?? ""} · ${season.name}`.replace(/^ · /, "") : "Transfers"}
        title="Transfers"
      />
      <div className="space-y-3">
        {leagues.length > 1 && (
          <FilterTabs
            label="League"
            options={leagues.map((l) => ({
              label: l.name,
              to: at({ league: l.isDefault ? null : l.slug }),
              active: l.slug === league,
            }))}
          />
        )}
        {seasons.length > 1 && (
          <FilterTabs
            label="Season"
            options={seasons.map((s, i) => ({
              label: s.season.name,
              to: at({ league: leagueParam, season: i === 0 ? null : s.season.slug }),
              active: s.season.slug === season?.slug,
            }))}
          />
        )}
        {sections > 0 && divisions.length > 0 && (
          <FilterTabs
            label="Division"
            options={[
              { label: "All divisions", to: at({ league: leagueParam, season: seasonParam }), active: !division },
              ...divisions.map((d) => ({
                label: d.name,
                to: at({ league: leagueParam, season: seasonParam, division: d.division }),
                active: division === d.division,
              })),
            ]}
          />
        )}
        {current && !current.isDefault && (
          <p className="text-sm text-muted-text">
            {current.name} is {current.status === "active" ? "playing" : current.status}: its clubs no longer trade.
          </p>
        )}
        {shown && (
          <p className="text-sm text-muted-text">
            Moves of {shown.name} clubs this season: the club a player joined, or the club the player left.
          </p>
        )}
      </div>
      {!season ? (
        <EmptyState title="No seasons yet" />
      ) : sections === 0 ? (
        <EmptyState title="No transfers this season">This season had no transfer window.</EmptyState>
      ) : (
        <>
          {midseason && (
            <section aria-labelledby="midseason-fees" className="space-y-3">
              {sections > 1 && (
                <SectionHeader
                  id="midseason-fees"
                  title="Midseason transfer fees"
                  meta={`Players sold between clubs before round ${midseason.window!.effectiveRound}`}
                  tone="coral"
                />
              )}
              <TransferWindow data={shown ? bidsInDivision(midseason, shown.teams) : midseason} />
            </section>
          )}
          {window && (
            <section aria-labelledby="fees" className="space-y-3">
              {sections > 1 && (
                <SectionHeader
                  id="fees"
                  title={midseason ? "Preseason transfer fees" : "Transfer fees"}
                  meta="Players sold between clubs"
                  tone="coral"
                />
              )}
              <TransferWindow data={shown ? bidsInDivision(window, shown.teams) : window} />
            </section>
          )}
          {market && (
            <section aria-labelledby="market" className="space-y-3">
              {sections > 1 && (
                <SectionHeader id="market" title="Contracts" meta="Signings, renewals and releases" tone="violet" />
              )}
              <SeasonMarket data={shown ? inDivision(market, shown.teams) : market} />
            </section>
          )}
        </>
      )}
    </div>
  );
}

export function ErrorBoundary() {
  return <RouteError what="Transfers" />;
}
