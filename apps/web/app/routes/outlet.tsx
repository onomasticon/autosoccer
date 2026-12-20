import type { OutletResponse, PostListResponse } from "@autosoccer/contracts";
import { Link } from "react-router";
import { FollowToggle } from "../components/FollowToggle";
import { formatReach, KIND_LABEL, KindTag } from "../components/Outlets";
import { PostCard } from "../components/PostCard";
import { RouteError } from "../components/RouteError";
import { SectionHeader } from "../components/SectionHeader";
import { EmptyState } from "../components/States";
import { TeamBadge } from "../components/TeamBadge";
import { apiMaybe, apiOr404 } from "../lib/api.server";
import { seo } from "../lib/seo";
import type { Route } from "./+types/outlet";

const SOURCE_LABEL: Record<string, string> = {
  record: "the official record",
  replays: "match replays",
  tactics: "recorded tactics",
  finances: "club accounts",
  opinion: "their own opinion",
  rumour: "rumour (unverified)",
  insider: "unnamed sources (unverified)",
};

export async function loader({ params }: Route.LoaderArgs) {
  const [o, list] = await Promise.all([
    apiOr404<OutletResponse>(`/api/v1/voices/${encodeURIComponent(params.slug)}`),
    apiMaybe<PostListResponse>(`/api/v1/posts?outlet=${encodeURIComponent(params.slug)}&limit=50`),
  ]);
  return { ...o, posts: list?.posts ?? [] };
}

export const meta: Route.MetaFunction = ({ data }) =>
  data ? seo(data.outlet.name, `${KIND_LABEL[data.outlet.kind]}: ${data.outlet.tagline}`) : seo("Outlet not found");

export default function OutletPage({ loaderData: { outlet: o, members, posts, trackRecord } }: Route.ComponentProps) {
  const p = o.profile;
  return (
    <div className="space-y-8">
      <header className="card-surface space-y-3 p-6 sm:p-8" data-testid="outlet-header">
        <div className="flex flex-wrap items-center gap-2">
          <KindTag kind={o.kind} />
          {o.team && (
            <Link to={`/teams/${o.team.slug}`} className="inline-flex items-center gap-1.5 text-sm font-semibold">
              <TeamBadge team={o.team} size="sm" decorative /> {o.team.name}
            </Link>
          )}
        </div>
        <h1 className="font-display text-5xl font-extrabold uppercase italic leading-none">{o.name}</h1>
        <FollowToggle kind="outlet" slug={o.slug} name={o.name} />
        <p className="text-lg">{p.tagline}</p>
        <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <div>
            <dt className="text-muted-text">Followers</dt>
            <dd className="tabular font-display text-2xl font-extrabold">{formatReach(o.reach)}</dd>
          </div>
          <div>
            <dt className="text-muted-text">Credibility</dt>
            <dd className="tabular font-display text-2xl font-extrabold">{o.credibility}/100</dd>
          </div>
          {trackRecord && trackRecord.right + trackRecord.wrong > 0 && (
            <div data-testid="track-record">
              <dt className="text-muted-text">Calls</dt>
              <dd className="tabular font-display text-2xl font-extrabold">
                {trackRecord.right} right · {trackRecord.wrong} wrong
              </dd>
            </div>
          )}
        </dl>
        {trackRecord && trackRecord.changes.length > 0 && (
          <ul
            className="space-y-0.5 text-xs text-muted-text"
            data-testid="track-changes"
            aria-label="What their calls changed"
          >
            {trackRecord.changes.map((c) => (
              <li key={`${c.kind}-${c.at}`}>
                A {c.outcome} call moved {c.kind === "reach" ? "followers" : "credibility"} from{" "}
                {c.kind === "reach" ? formatReach(c.before) : c.before} to{" "}
                {c.kind === "reach" ? formatReach(c.after) : c.after}
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-text">
          A fictional outlet. Its audience and credibility start from the league's seed and only change through recorded
          events, such as calls that turn out right or wrong.
        </p>
      </header>
      <div className="grid gap-8 lg:grid-cols-12">
        <div className="space-y-8 lg:col-span-7">
          <section aria-labelledby="format">
            <SectionHeader id="format" title={p.format.name} meta={p.format.cadence} />
            <div className="card-surface space-y-3 p-5 text-sm">
              <p>{p.format.description}</p>
              <p>
                <span className="font-semibold">Where they stand:</span> {p.stance}
              </p>
              <p>
                <span className="font-semibold">Why they publish:</span> {p.motive}
              </p>
              <p>
                <span className="font-semibold">Knows about:</span> {p.expertise.join(", ")}.
              </p>
              <p>
                <span className="font-semibold">Draws on:</span> {p.sources.map((s) => SOURCE_LABEL[s] ?? s).join(", ")}
                .
              </p>
            </div>
          </section>
          <section aria-labelledby="archive">
            <SectionHeader id="archive" title="Archive" />
            {posts.length ? (
              <div className="space-y-4" data-testid="outlet-archive">
                {posts.map((p) => (
                  <PostCard key={p.slug} post={p} />
                ))}
              </div>
            ) : (
              <EmptyState title="Nothing published yet">
                {o.name} hasn't published anything yet. Everything they post will stay here, including takes they later
                walk back.
              </EmptyState>
            )}
          </section>
        </div>
        <aside className="space-y-8 lg:col-span-5" aria-label={`${o.name}: people`}>
          <section aria-labelledby="people">
            <SectionHeader id="people" title="People" />
            {o.anonymous ? (
              <p className="card-surface p-5 text-sm text-muted-text">Anonymous: nobody knows who runs it.</p>
            ) : (
              <ul className="card-surface divide-y divide-line text-sm" data-testid="outlet-members">
                {members.map((m) => (
                  <li key={m.person.slug} className="flex flex-wrap items-baseline gap-x-2 px-5 py-3">
                    <Link to={`/people/${m.person.slug}`} className="font-semibold underline underline-offset-4">
                      {m.person.name}
                    </Link>
                    <span className="capitalize text-muted-text">{m.title}</span>
                    {m.note && <span className="w-full text-xs text-muted-text">{m.note}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

export function ErrorBoundary() {
  return <RouteError what="Outlet" />;
}
