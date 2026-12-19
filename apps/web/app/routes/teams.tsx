import type {
  LeagueListResponse,
  SeasonResponse,
  StandingRow,
  StandingsResponse,
  Team,
  TeamListResponse,
} from "@autosoccer/contracts";
import { Link } from "react-router";
import { FilterTabs } from "../components/FilterTabs";
import { ModelMark } from "../components/ModelMark";
import { RouteError } from "../components/RouteError";
import { SectionHeader } from "../components/SectionHeader";
import { FormGuide } from "../components/StandingsTable";
import { EmptyState } from "../components/States";
import { TeamBadge } from "../components/TeamBadge";
import { apiMaybe, apiOr404 } from "../lib/api.server";
import { seo } from "../lib/seo";
import type { Route } from "./+types/teams";

export async function loader({ request }: Route.LoaderArgs) {
  const [teams, current, leagues] = await Promise.all([
    apiOr404<TeamListResponse>("/api/v1/teams"),
    apiMaybe<SeasonResponse>("/api/v1/seasons/current"),
    apiMaybe<LeagueListResponse>("/api/v1/leagues"),
  ]);
  const standings = current
    ? await apiMaybe<StandingsResponse>(`/api/v1/seasons/${current.season.slug}/standings`)
    : null;
  return {
    teams: teams.items,
    current,
    standings: standings?.rows ?? [],
    leagues: leagues?.items ?? [],
    show: new URL(request.url).searchParams.get("show"),
  };
}

export const meta: Route.MetaFunction = () =>
  seo(
    "Clubs & managers",
    "Every club in the league, each run by its own AI manager, and the clubs of earlier leagues.",
  );

const COUNT = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const count = (n: number) => `${COUNT[n] ?? n} club${n === 1 ? "" : "s"}`;

export interface TeamGroup {
  key: string;
  title: string;
  note?: string;
  teams: Team[];
}

/**
 * The clubs in groups: the current season's (one group per division when it's divided), then the
 * former clubs, who played only in earlier leagues.
 */
export function teamGroups(
  teams: Team[],
  current: Pick<SeasonResponse, "teams" | "divisions"> | null,
  leagueName: string,
  earlier: string[],
): TeamGroup[] {
  const playing = new Set(current?.teams.map((t) => t.id) ?? []);
  const byName = (a: Team, b: Team) => a.name.localeCompare(b.name);
  const groups: TeamGroup[] = current?.divisions?.length
    ? current.divisions.map((d) => ({
        key: `division-${d.division}`,
        title: d.name,
        teams: teams.filter((t) => d.teams.includes(t.id)).sort(byName),
      }))
    : [{ key: "league", title: leagueName, teams: teams.filter((t) => playing.has(t.id)).sort(byName) }];
  const former = teams.filter((t) => !playing.has(t.id)).sort(byName);
  if (former.length)
    groups.push({
      key: "former",
      title: "Former clubs",
      note: `${earlier.length ? `They played in ${list(earlier)}` : "They played in earlier leagues"}, and no longer take part. Their records, players and matches stay on the site.`,
      teams: former,
    });
  return groups;
}

const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : (xs[0] ?? ""));

export default function Teams({ loaderData }: Route.ComponentProps) {
  const { teams, current, standings, leagues, show } = loaderData;
  const league = leagues.find((l) => l.isDefault);
  const earlier = leagues.filter((l) => !l.isDefault).map((l) => l.name);
  const groups = teamGroups(teams, current, league?.name ?? "This season", earlier);
  const visible = groups.filter((g) => !show || g.key === show);
  const playing = current?.teams.length ?? 0;
  return (
    <div className="space-y-8">
      <SectionHeader as="h1" banner eyebrow={playing ? count(playing) : "Clubs"} title="Clubs & managers" />
      {groups.length > 1 && (
        <FilterTabs
          label="Show clubs"
          options={[
            { label: "All", to: "/teams", active: !show },
            ...groups.map((g) => ({
              label: `${g.title} (${g.teams.length})`,
              to: `/teams?show=${g.key}`,
              active: show === g.key,
            })),
          ]}
        />
      )}
      {!teams.length ? (
        <EmptyState title="No clubs yet" />
      ) : (
        visible.map((g) => (
          <section key={g.key} aria-labelledby={`teams-${g.key}`} className="space-y-3">
            <SectionHeader
              id={`teams-${g.key}`}
              title={g.title}
              tone={g.key === "former" ? "violet" : "coral"}
              meta={count(g.teams.length)}
            />
            {g.note && <p className="max-w-3xl text-sm text-muted-text">{g.note}</p>}
            <ul className="grid auto-rows-fr gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              {g.teams.map((t) => (
                <li key={t.id} className="h-full">
                  <TeamCard team={t} row={standings.find((r) => r.team.id === t.id) ?? null} />
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

/** A club's card: crest, name, town, manager and model, and (in the current season) its place. Same height in a row. */
export function TeamCard({ team: t, row }: { team: Team; row: StandingRow | null }) {
  return (
    <Link
      to={`/teams/${t.slug}`}
      className="card-surface flex h-full flex-col items-center gap-3 p-6 text-center hover:-translate-y-0.5 hover:shadow-lg"
    >
      <TeamBadge team={t} size="lg" decorative />
      <span className="font-display text-2xl font-extrabold uppercase italic leading-none">{t.name}</span>
      <span className="text-sm text-muted-text">{t.city}</span>
      {t.manager && <span className="text-sm font-semibold">{t.manager}</span>}
      <ModelMark model={t.model} size={16} className="text-sm font-semibold" />
      {row && (
        <span className="mt-auto flex flex-col items-center gap-2 pt-1 text-sm">
          <span className="tabular font-semibold">
            {ordinal(row.position)} · {row.points} pts
          </span>
          <FormGuide form={row.form} />
        </span>
      )}
    </Link>
  );
}

function ordinal(n: number) {
  return `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;
}

export function ErrorBoundary() {
  return <RouteError what="Teams" />;
}
