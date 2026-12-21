import type { ShowResponse } from "@autosoccer/contracts";
import { PROGRAMME_NAMES } from "@autosoccer/contracts";
import { Link } from "react-router";
import { RouteError } from "../components/RouteError";
import { ShowPlayer } from "../components/show/ShowPlayer";
import { apiOr404 } from "../lib/api.server";
import { useFollowedClub } from "../lib/follow";
import { formatDate } from "../lib/format";
import { seo } from "../lib/seo";
import type { Route } from "./+types/show";

export async function loader({ params }: Route.LoaderArgs) {
  return apiOr404<ShowResponse>(`/api/v1/shows/${encodeURIComponent(params.slug)}`);
}

export const meta: Route.MetaFunction = ({ data }) =>
  data
    ? seo(
        data.edition.title,
        `${PROGRAMME_NAMES[data.edition.programme]}: ${data.edition.season.name}, round ${data.edition.round}.`,
      )
    : seo("Show not found");

export default function ShowPage({ loaderData: { edition: e } }: Route.ComponentProps) {
  const { slug: followed } = useFollowedClub();
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="space-y-1">
        <p className="text-xs font-bold uppercase tracking-widest text-secondary">
          <Link to="/shows" className="hover:underline">
            Round shows
          </Link>{" "}
          · {PROGRAMME_NAMES[e.programme]}
        </p>
        <h1 className="font-display text-4xl font-extrabold uppercase italic">{e.title}</h1>
        <p className="text-sm text-muted-text">
          {e.league.name} · {e.season.name}, round {e.round}
          {e.publishedAt ? ` · published ${formatDate(e.publishedAt)}` : ""}
        </p>
      </header>
      {e.status === "published" ? (
        <ShowPlayer edition={e} followed={followed} />
      ) : (
        <p className="card-surface p-6" data-testid="show-preparing">
          {e.status === "failed"
            ? "This edition couldn't be produced. It will be tried again automatically."
            : "This edition is being prepared from the round's official record. Check back in a few minutes."}
        </p>
      )}
      <section className="card-surface space-y-2 p-4 text-sm" aria-labelledby="about-show">
        <h2 id="about-show" className="font-display text-lg font-bold">
          About this show
        </h2>
        <p>
          Every result, score, table and fixture comes from the official record as it stood at the cutoff (
          {formatDate(e.cutoff)}). Match pictures are the league's own 2D replays. The presenters are AI characters;
          {e.writer.kind === "model"
            ? ` their lines were written by ${e.writer.model} and checked against the record.`
            : " their lines come from templates filled from the record."}
          {e.voiced ? " Voices are AI-generated." : ""}
        </p>
        {e.notes.length > 0 && (
          <ul className="list-disc pl-5 text-muted-text">
            {e.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export function ErrorBoundary() {
  return <RouteError what="Show" />;
}
