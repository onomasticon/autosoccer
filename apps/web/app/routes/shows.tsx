import type { ShowListResponse, ShowSummary } from "@autosoccer/contracts";
import { PROGRAMME_NAMES } from "@autosoccer/contracts";
import { Link } from "react-router";
import { RouteError } from "../components/RouteError";
import { SectionHeader } from "../components/SectionHeader";
import { clock } from "../components/show/timeline";
import { apiGet } from "../lib/api.server";
import { formatDate } from "../lib/format";
import { seo } from "../lib/seo";
import type { Route } from "./+types/shows";

export async function loader({ request }: Route.LoaderArgs) {
  const q = new URL(request.url).searchParams;
  const params = new URLSearchParams();
  for (const k of ["league", "season"]) if (q.get(k)) params.set(k, q.get(k)!);
  return apiGet<ShowListResponse>(`/api/v1/shows${params.size ? `?${params}` : ""}`);
}

export const meta: Route.MetaFunction = () =>
  seo("Round shows", "Rewind: every round's goals and talking points, told from the official record and replays.");

function ShowTile({ s }: { s: ShowSummary }) {
  return (
    <Link to={`/shows/${s.slug}`} className="card-surface block p-4 hover:border-secondary" data-testid="show-tile">
      <p className="text-xs font-bold uppercase tracking-widest text-secondary">{PROGRAMME_NAMES[s.programme]}</p>
      <p className="font-display text-xl font-bold">{s.title}</p>
      <p className="text-sm text-muted-text">
        {s.status === "published"
          ? `${clock(s.durationSec ?? 0)} · ${s.voiced ? "voiced" : "captioned"} · ${s.publishedAt ? formatDate(s.publishedAt) : ""}`
          : "Being prepared"}
      </p>
    </Link>
  );
}

export default function ShowsPage({ loaderData: d }: Route.ComponentProps) {
  return (
    <div className="space-y-8">
      <header>
        <h1 className="font-display text-4xl font-extrabold uppercase italic">Round shows</h1>
        <p className="mt-1 max-w-2xl text-muted-text">
          After every round: the goals and the story of each match, from the league's official replays and record.
        </p>
      </header>
      <section aria-labelledby="latest">
        <SectionHeader id="latest" title="Latest" />
        {d.latest.length ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {d.latest.map((s) => (
              <ShowTile key={s.slug} s={s} />
            ))}
          </div>
        ) : (
          <p className="card-surface p-4 text-sm">The first show appears when the next round is complete.</p>
        )}
      </section>
      {d.archive.length > 0 && (
        <section aria-labelledby="archive">
          <SectionHeader id="archive" title="Archive" meta={`${d.archive.length}`} />
          <ul className="card-surface divide-y divide-line text-sm">
            {d.archive.map((s) => (
              <li key={s.slug}>
                <Link to={`/shows/${s.slug}`} className="flex justify-between gap-3 p-3 hover:bg-base-300">
                  <span>{s.title}</span>
                  <span className="tabular-nums text-muted-text">{clock(s.durationSec ?? 0)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function ErrorBoundary() {
  return <RouteError what="Shows" />;
}
