/**
 * Follow people, outlets and stories (#204): like the followed club, stored on this device only
 * (nothing is sent to the server, so cached pages stay the same for everyone). The server renders
 * the neutral state; follows appear after hydration.
 */
import { useCallback, useSyncExternalStore } from "react";

export const VOICES_KEY = "autosoccer.follows";
const VERSION = 1;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const FOLLOW_KINDS = ["person", "outlet", "story"] as const;
export type FollowKind = (typeof FOLLOW_KINDS)[number];
/** At most this many follows of each kind are kept (the oldest go first). */
export const MAX_PER_KIND = 50;

export interface FollowSet {
  v: typeof VERSION;
  person: string[];
  outlet: string[];
  story: string[];
}

const empty = (): FollowSet => ({ v: VERSION, person: [], outlet: [], story: [] });

/** Parses a stored value: anything malformed is dropped, bad entries are skipped. */
export function parseFollows(raw: string | null): FollowSet {
  if (!raw) return empty();
  try {
    const v = JSON.parse(raw) as Partial<FollowSet>;
    if (v?.v !== VERSION) return empty();
    const list = (x: unknown) =>
      Array.isArray(x)
        ? [...new Set(x.filter((s): s is string => typeof s === "string" && SLUG.test(s) && s.length <= 96))].slice(
            -MAX_PER_KIND,
          )
        : [];
    return { v: VERSION, person: list(v.person), outlet: list(v.outlet), story: list(v.story) };
  } catch {
    return empty();
  }
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

const listeners = new Set<() => void>();
let cache: { raw: string | null; set: FollowSet } | null = null;

export function readFollows(): FollowSet {
  const s = storage();
  if (!s) return empty();
  let raw: string | null = null;
  try {
    raw = s.getItem(VOICES_KEY);
  } catch {
    return empty();
  }
  if (cache && cache.raw === raw) return cache.set;
  cache = { raw, set: parseFollows(raw) };
  return cache.set;
}

function write(set: FollowSet) {
  try {
    storage()?.setItem(VOICES_KEY, JSON.stringify(set));
  } catch {
    // blocked or full storage: the follow just doesn't persist
  }
  for (const l of listeners) l();
}

export function toggleFollow(kind: FollowKind, slug: string) {
  if (!SLUG.test(slug)) return;
  const cur = readFollows();
  const has = cur[kind].includes(slug);
  write({ ...cur, [kind]: has ? cur[kind].filter((s) => s !== slug) : [...cur[kind], slug].slice(-MAX_PER_KIND) });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => e.key === VOICES_KEY && l();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
};
const SERVER: FollowSet | null = null;

/** The device's follows, or null until hydrated (render the neutral state then). */
export function useFollows(): {
  follows: FollowSet | null;
  toggle: (kind: FollowKind, slug: string) => void;
} {
  const follows = useSyncExternalStore(subscribe, readFollows, () => SERVER);
  const toggle = useCallback((kind: FollowKind, slug: string) => toggleFollow(kind, slug), []);
  return { follows, toggle };
}

/** Whether a post matches what this device follows (its outlet, author, story, or the followed club). */
export function followsPost(
  f: FollowSet,
  club: string | null,
  p: {
    outlet: { slug: string; team: { slug: string } | null };
    author: { slug: string } | null;
    story: { slug: string } | null;
  },
): boolean {
  return (
    f.outlet.includes(p.outlet.slug) ||
    (!!p.author && f.person.includes(p.author.slug)) ||
    (!!p.story && f.story.includes(p.story.slug)) ||
    (!!club && p.outlet.team?.slug === club)
  );
}
