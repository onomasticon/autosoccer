import type { Post, PostFormat, PostLabel } from "@autosoccer/contracts";
import { Link } from "react-router";
import { formatDate } from "../lib/format";
import { KindTag } from "./Outlets";

export const FORMAT_LABEL: Record<PostFormat, string> = {
  reaction: "Reaction",
  statement: "Fan statement",
  watchalong: "Watchalong",
  "podcast-excerpt": "Podcast excerpt",
  analysis: "Analysis",
  "transfer-talk": "Transfer talk",
  rumour: "Rumour",
  satire: "Satire",
  revisit: "Revisited",
};

/** What a post is, said plainly and never styled like an official report. */
export const LABEL_TEXT: Record<PostLabel, string> = {
  opinion: "Opinion",
  prediction: "Prediction",
  rumour: "Unverified rumour",
  satire: "Satire: not real news",
  analysis: "Analysis",
  statement: "Supporters' statement",
};

/** Each format reads differently: a statement is formal, a watchalong is a running thread. */
const FORMAT_FRAME: Record<PostFormat, string> = {
  reaction: "border-l-4 border-coral",
  statement: "border-2 border-ink",
  watchalong: "border-l-4 border-match-blue",
  "podcast-excerpt": "border-l-4 border-violet",
  analysis: "border-l-4 border-ink",
  "transfer-talk": "border-l-4 border-dashed border-coral",
  rumour: "border-l-4 border-dashed border-muted",
  satire: "border-l-4 border-yellow bg-yellow/10",
  revisit: "border-l-4 border-violet bg-violet/5",
};

export function PredictionBadge({ p }: { p: NonNullable<Post["prediction"]> }) {
  const tone =
    p.outcome === "right" ? "bg-success text-ink" : p.outcome === "wrong" ? "bg-coral text-ink" : "bg-line text-ink";
  return (
    <span className={`rounded px-1.5 py-0.5 text-xs font-bold ${tone}`} data-testid="prediction">
      {p.outcome === "right" ? "Called it" : p.outcome === "wrong" ? "Got it wrong" : "Prediction open"}: {p.claim}
    </span>
  );
}

export function PostCard({
  post: p,
  compact = false,
  inStory = false,
}: {
  post: Post;
  /** Only the first paragraph, for match and club pages. */
  compact?: boolean;
  /** Shown inside its own story's timeline: no link back to the story. */
  inStory?: boolean;
}) {
  return (
    <article
      className={`card-surface space-y-2 p-4 ${FORMAT_FRAME[p.format]}`}
      data-testid="post-card"
      data-format={p.format}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <KindTag kind={p.outlet.kind} />
        <span className="font-bold uppercase tracking-wider text-muted-text">{FORMAT_LABEL[p.format]}</span>
        <span className="rounded bg-surface px-1.5 py-0.5 font-semibold ring-1 ring-line">{LABEL_TEXT[p.label]}</span>
      </div>
      <h3 className="font-display text-xl font-extrabold leading-tight">
        <Link to={`/posts/${p.slug}`} className="hover:text-violet-deep">
          {p.title}
        </Link>
      </h3>
      <p className="text-xs text-muted-text">
        <Link to={`/voices/${p.outlet.slug}`} className="font-semibold text-ink underline underline-offset-4">
          {p.outlet.name}
        </Link>
        {p.author && (
          <>
            {" · "}
            <Link to={`/people/${p.author.slug}`} className="underline underline-offset-4">
              {p.author.name}
            </Link>
          </>
        )}
        {" · "}
        {formatDate(p.publishedAt)}
      </p>
      {p.withdrawn && (
        <p
          className="rounded bg-yellow px-3 py-2 text-xs font-semibold text-ink"
          role="note"
          data-testid="post-withdrawn"
        >
          Withdrawn by the league on {formatDate(p.withdrawn.at)}: {p.withdrawn.reason} The post is kept here unchanged.
        </p>
      )}
      {p.audio && !p.withdrawn && (
        <figure className="space-y-1" data-testid="post-audio">
          {/* biome-ignore lint/a11y/useMediaCaption: the post's text below is the transcript */}
          <audio controls preload="none" src={p.audio.url} className="w-full" aria-label={`Listen: ${p.title}`} />
          <figcaption className="text-xs text-muted-text">
            Listen ({formatDuration(p.audio.durationSec)}) · an AI voice reading this post, word for word
          </figcaption>
        </figure>
      )}
      <p className={`whitespace-pre-line text-sm ${p.withdrawn ? "text-muted-text" : ""}`}>
        {compact ? p.body.split("\n\n")[0] : p.body}
      </p>
      {p.prediction && <PredictionBadge p={p.prediction} />}
      {p.revisits && (
        <p className="text-xs">
          Revisits{" "}
          <Link to={`/posts/${p.revisits.slug}`} className="underline underline-offset-4">
            {p.revisits.title}
          </Link>
        </p>
      )}
      {p.story && !inStory && (
        <p className="text-xs" data-testid="post-story-link">
          Part of a developing story:{" "}
          <Link to={`/stories/${p.story.slug}`} className="font-semibold underline underline-offset-4">
            {p.story.title}
          </Link>
        </p>
      )}
      {p.revisitedBy.length > 0 && (
        <p className="text-xs">
          Later revisited in{" "}
          {p.revisitedBy.map((r, i) => (
            <span key={r.slug}>
              {i > 0 && ", "}
              <Link to={`/posts/${r.slug}`} className="underline underline-offset-4">
                {r.title}
              </Link>
            </span>
          ))}
        </p>
      )}
    </article>
  );
}

const formatDuration = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
