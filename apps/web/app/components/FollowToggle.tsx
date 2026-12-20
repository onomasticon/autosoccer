/** Follow or unfollow a person, outlet or story on this device (#204). */
import { type FollowKind, useFollows } from "../lib/followVoices";

const btn =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet disabled:opacity-60";

const NOUN: Record<FollowKind, string> = { person: "person", outlet: "channel", story: "story" };

export function FollowToggle({ kind, slug, name }: { kind: FollowKind; slug: string; name: string }) {
  const { follows, toggle } = useFollows();
  const on = !!follows?.[kind].includes(slug);
  return (
    <button
      type="button"
      className={`${btn} ${on ? "border-line bg-lavender text-ink hover:border-violet" : "border-violet bg-violet text-white hover:bg-violet-deep"}`}
      disabled={!follows}
      aria-pressed={on}
      aria-label={`${on ? "Following" : `Follow ${NOUN[kind]}`} ${name}`}
      onClick={() => toggle(kind, slug)}
      data-testid={`follow-${kind}`}
    >
      <span aria-hidden>{on ? "★" : "☆"}</span>
      {on ? "Following" : `Follow ${NOUN[kind]}`}
    </button>
  );
}
