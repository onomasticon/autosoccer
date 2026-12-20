import type { StoryResponse } from "@autosoccer/contracts";
import { Link } from "react-router";
import { FollowToggle } from "../components/FollowToggle";
import { PostCard } from "../components/PostCard";
import { RouteError } from "../components/RouteError";
import { SectionHeader } from "../components/SectionHeader";
import { apiOr404 } from "../lib/api.server";
import { seo } from "../lib/seo";
import type { Route } from "./+types/story";

export async function loader({ params }: Route.LoaderArgs) {
  return apiOr404<StoryResponse>(`/api/v1/stories/${encodeURIComponent(params.slug)}`);
}

export const meta: Route.MetaFunction = ({ data }) =>
  data ? seo(data.story.title, `A developing story from ${data.story.season.name}.`) : seo("Story not found");

const STATUS: Record<StoryResponse["story"]["status"], string> = {
  open: "Open",
  developing: "Developing",
  resolved: "Resolved",
  fizzled: "Fizzled out",
  withdrawn: "Withdrawn",
};

export default function StoryPage({ loaderData: { story: s, timeline } }: Route.ComponentProps) {
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header className="space-y-2">
        <p className="text-xs font-bold uppercase tracking-wide text-muted-text">
          Developing story · {s.season.name} · rounds {s.openedRound}
          {s.lastRound > s.openedRound ? `–${s.lastRound}` : ""}
        </p>
        <h1 className="font-display text-4xl font-extrabold uppercase italic leading-none">{s.title}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span
            className="rounded-full bg-violet px-2.5 py-0.5 text-xs font-bold text-white"
            data-testid="story-status"
          >
            {STATUS[s.status]}
          </span>
          <Link to={`/teams/${s.team.slug}`} className="underline underline-offset-4">
            {s.team.name}
          </Link>
          {s.player?.slug && (
            <Link to={`/people/${s.player.slug}`} className="underline underline-offset-4">
              {s.player.name}
            </Link>
          )}
        </p>
        {s.resolution && <p className="text-sm text-muted-text">{s.resolution}</p>}
        <FollowToggle kind="story" slug={s.slug} name={s.title} />
      </header>
      <section aria-labelledby="timeline">
        <SectionHeader id="timeline" title="Timeline" meta={`${s.postCount} posts`} />
        <ol className="space-y-4" data-testid="story-timeline">
          {timeline.map((i) =>
            i.type === "event" ? (
              <li key={`e-${i.at}-${i.kind}`} className="card-surface border-l-4 border-violet p-4 text-sm">
                <p className="text-xs font-bold uppercase tracking-wide text-muted-text">On record · Round {i.round}</p>
                <p className="mt-1">{i.text}</p>
                <Link to={`/matches/${i.matchId}`} className="mt-2 inline-block text-xs underline underline-offset-4">
                  Match record
                </Link>
              </li>
            ) : (
              <li key={i.post.slug}>
                <PostCard post={i.post} inStory />
              </li>
            ),
          )}
        </ol>
      </section>
      <p className="text-xs text-muted-text">
        Stories are found in the official record after each round. The posts are fictional voices, labelled for what
        they are; nothing here explains a decision that isn't on record.
      </p>
    </div>
  );
}

export function ErrorBoundary() {
  return <RouteError what="Story" />;
}
