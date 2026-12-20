import type { PostListResponse, StoryListResponse } from "@autosoccer/contracts";
import { useState } from "react";
import { Link } from "react-router";
import { PostCard } from "../components/PostCard";
import { RouteError } from "../components/RouteError";
import { SectionHeader } from "../components/SectionHeader";
import { StoryList } from "../components/StoryList";
import { apiMaybe } from "../lib/api.server";
import { useFollowedClub } from "../lib/follow";
import { followsPost, useFollows } from "../lib/followVoices";
import { seo } from "../lib/seo";
import type { Route } from "./+types/feed";

export async function loader() {
  const [posts, stories] = await Promise.all([
    apiMaybe<PostListResponse>("/api/v1/posts?limit=60"),
    apiMaybe<StoryListResponse>("/api/v1/stories?limit=6"),
  ]);
  return { posts: posts?.posts ?? [], stories: stories?.stories ?? [] };
}

export const meta: Route.MetaFunction = () =>
  seo("The feed", "What the league's fan channels, supporter groups and creators are saying, labelled for what it is.");

export default function FeedPage({ loaderData: { posts, stories } }: Route.ComponentProps) {
  const [tab, setTab] = useState<"all" | "following">("all");
  const { follows } = useFollows();
  const { slug: club } = useFollowedClub([]);
  const shown = tab === "following" && follows ? posts.filter((p) => followsPost(follows, club, p)) : posts;
  const tabBtn = (t: typeof tab, label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === t}
      onClick={() => setTab(t)}
      disabled={t === "following" && !follows}
      className={`min-h-10 rounded-lg px-4 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet ${tab === t ? "bg-violet text-white" : "border border-line bg-surface"}`}
    >
      {label}
    </button>
  );
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header className="space-y-2">
        <h1 className="font-display text-5xl font-extrabold uppercase italic leading-none">The feed</h1>
        <p className="text-sm text-muted-text">
          Fan channels, supporter groups and creators. Every post is fictional and says what it is: opinion, prediction,
          rumour or satire. For what actually happened, the{" "}
          <Link to="/news" className="underline underline-offset-4">
            news
          </Link>{" "}
          and match records are official.
        </p>
      </header>
      {stories.length > 0 && (
        <section aria-labelledby="stories">
          <SectionHeader id="stories" title="Developing stories" />
          <StoryList stories={stories} />
        </section>
      )}
      <section aria-labelledby="posts" className="space-y-4">
        <SectionHeader id="posts" title="Latest posts" />
        <div role="tablist" aria-label="Which posts" className="flex gap-2">
          {tabBtn("all", "Everything")}
          {tabBtn("following", "Following")}
        </div>
        {shown.length ? (
          <ol className="space-y-4" data-testid="feed-posts">
            {shown.map((p) => (
              <li key={p.slug}>
                <PostCard post={p} />
              </li>
            ))}
          </ol>
        ) : (
          <p className="card-surface p-5 text-sm text-muted-text" data-testid="feed-empty">
            {tab === "following"
              ? "Nothing from what you follow yet. Follow a club, a channel, a person or a story and their posts appear here."
              : "No posts yet. Voices start talking once a round has been played."}
          </p>
        )}
      </section>
    </div>
  );
}

export function ErrorBoundary() {
  return <RouteError what="Feed" />;
}
