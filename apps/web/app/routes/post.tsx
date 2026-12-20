import type { PostResponse } from "@autosoccer/contracts";
import { Link } from "react-router";
import { LABEL_TEXT, PostCard } from "../components/PostCard";
import { RouteError } from "../components/RouteError";
import { SectionHeader } from "../components/SectionHeader";
import { apiOr404 } from "../lib/api.server";
import { formatDate } from "../lib/format";
import { seo } from "../lib/seo";
import type { Route } from "./+types/post";

export async function loader({ params }: Route.LoaderArgs) {
  return apiOr404<PostResponse>(`/api/v1/posts/${encodeURIComponent(params.slug)}`);
}

export const meta: Route.MetaFunction = ({ data }) =>
  data ? seo(data.post.title, `${LABEL_TEXT[data.post.label]} from ${data.post.outlet.name}.`) : seo("Post not found");

const sourceHref = (s: { table: string; id: string }) =>
  s.table === "matches" ? `/matches/${s.id}` : s.table === "fixtures" ? `/matchday/${s.id}` : null;

export default function PostPage({ loaderData: { post: p } }: Route.ComponentProps) {
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      {p.story && (
        <p className="text-sm" data-testid="post-story">
          Part of a developing story:{" "}
          <Link to={`/stories/${p.story.slug}`} className="font-semibold underline underline-offset-4">
            {p.story.title}
          </Link>
        </p>
      )}
      <PostCard post={p} />
      <section aria-labelledby="record">
        <SectionHeader id="record" title="What the record says" meta="Official" />
        {p.citations.length ? (
          <ul className="card-surface divide-y divide-line text-sm" data-testid="post-citations">
            {p.citations.map((c) => {
              const href = sourceHref(c.source);
              return (
                <li key={c.factId} className="flex flex-wrap items-baseline gap-x-2 px-5 py-3">
                  <span>{c.text}</span>
                  {href && (
                    <Link to={href} className="ml-auto text-xs underline underline-offset-4">
                      Match record
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="card-surface p-5 text-sm text-muted-text">
            {p.label === "rumour"
              ? "Nothing on record backs this up. It stays a rumour until the record says otherwise, however many accounts repeat it."
              : "This post makes no factual claims."}
          </p>
        )}
      </section>
      <p className="text-xs text-muted-text">
        {p.outlet.name} is a fictional voice. This post was written by{" "}
        {p.writer.kind === "model" ? `an AI model (${p.writer.model})` : "the league's offline template writer"} from
        the official record up to {formatDate(p.knowledgeAsOf)}, and is never edited after publishing.
      </p>
    </div>
  );
}

export function ErrorBoundary() {
  return <RouteError what="Post" />;
}
