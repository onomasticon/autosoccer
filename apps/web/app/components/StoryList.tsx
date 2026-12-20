/** A compact list of developing stories (#204), for the feed, homepage, club and career pages. */
import type { StorySummary } from "@autosoccer/contracts";
import { Link } from "react-router";

const STATUS: Record<StorySummary["status"], string> = {
  open: "Open",
  developing: "Developing",
  resolved: "Resolved",
  fizzled: "Fizzled out",
  withdrawn: "Withdrawn",
};

export function StoryList({ stories }: { stories: StorySummary[] }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2" data-testid="story-list">
      {stories.map((s) => (
        <li key={s.slug}>
          <Link
            to={`/stories/${s.slug}`}
            className="card-surface block h-full border-l-4 border-violet p-4 hover:border-violet-deep focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet"
          >
            <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-muted-text">
              <span
                className={`rounded-full px-2 py-0.5 normal-case ${s.status === "resolved" || s.status === "fizzled" ? "bg-line text-ink" : "bg-coral text-white"}`}
              >
                {STATUS[s.status]}
              </span>
              {s.season.name} · round {s.openedRound}
              {s.lastRound > s.openedRound ? `–${s.lastRound}` : ""}
            </span>
            <span className="mt-1 block font-display text-lg font-extrabold leading-tight">{s.title}</span>
            <span className="mt-1 block text-xs text-muted-text">
              {s.postCount} post{s.postCount === 1 ? "" : "s"}
              {s.resolution ? ` · ${s.resolution}` : ""}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
