/**
 * Show playback (show/1), as pure functions of the programme clock: what's on screen at t, which line
 * is being spoken, which replay tick a clip is at, and the score at that tick. Seeking anywhere gives
 * the same picture as playing up to it, so dialogue, graphics and clips stay in sync.
 */
import type { ShowChapter, ShowCue } from "@autosoccer/contracts";

export type Speech = Extract<ShowCue, { kind: "speech" }>;
export type Clip = Extract<ShowCue, { kind: "clip" }>;
export type Card = Extract<ShowCue, { kind: "card" }>;

const active = (c: { at: number; dur: number }, t: number) => t >= c.at && t < c.at + c.dur;

export function onScreen(cues: readonly ShowCue[], t: number): { clip: Clip | null; card: Card | null } {
  let clip: Clip | null = null;
  let card: Card | null = null;
  for (const c of cues) {
    if (!active(c, t)) continue;
    if (c.kind === "clip") clip = c;
    else if (c.kind === "card") card = c;
  }
  return { clip, card };
}

export function speaking(cues: readonly ShowCue[], t: number): Speech | null {
  for (const c of cues) if (c.kind === "speech" && active(c, t)) return c;
  return null;
}

/** The replay tick a clip shows at programme time t. */
export const clipTick = (c: Clip, t: number) =>
  Math.min(c.toTick, Math.max(c.fromTick, Math.round(c.fromTick + (t - c.at) * c.tickRate * c.rate)));

/** The official score at a replay tick (goals at or before it). */
export function scoreAt(c: Pick<Clip, "goals">, tick: number) {
  const s = { home: 0, away: 0 };
  for (const g of c.goals) if (g.tick <= tick) s[g.side]++;
  return s;
}

export function chapterAt(chapters: readonly ShowChapter[], t: number): ShowChapter | null {
  let out: ShowChapter | null = null;
  for (const ch of chapters) if (t >= ch.at) out = ch;
  return out;
}

/** The next clip from t (for preloading its replay). */
export function nextClip(cues: readonly ShowCue[], t: number): Clip | null {
  let best: Clip | null = null;
  for (const c of cues) if (c.kind === "clip" && c.at + c.dur > t && (!best || c.at < best.at)) best = c;
  return best;
}

export const clock = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** A start time from a link: ?t=90, ?t=1:30 or ?chapter=<id>. */
export function startFrom(search: URLSearchParams, chapters: readonly ShowChapter[]): number {
  const ch = search.get("chapter");
  if (ch) {
    const c = chapters.find((x) => x.id === ch);
    if (c) return c.at;
  }
  const t = search.get("t");
  if (!t) return 0;
  const m = /^(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(t);
  return m ? Number(m[1] ?? 0) * 60 + Number(m[2]) : 0;
}
