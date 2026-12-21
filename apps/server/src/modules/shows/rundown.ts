/**
 * Rundown layout (show/1): a programme is planned as blocks (chapters, cards with lines spoken
 * over them, clips with commentary anchored inside them, pauses), then laid out on one clock.
 * Speech never overlaps: a line that would start while another is still speaking waits, and a card
 * stays up until its lines are done.
 */
import type { ShowCard, ShowChapter, ShowCue, SpeechLabel } from "@autosoccer/contracts";
import type { z } from "zod";

export type Label = z.infer<typeof SpeechLabel>;
export type Source = { table: string; id: string };

export interface Line {
  id: string;
  speaker: string;
  text: string;
  label: Label;
  sources: Source[];
  /** Statements this line may draw numbers from (the writer's number check). */
  facts: string[];
  /** Said before the result it's about has been shown: no results, no scores. */
  preResult?: boolean;
  /** Lower is voiced first when the budget is short. */
  priority: number;
}

export type ClipSpec = Omit<Extract<ShowCue, { kind: "clip" }>, "kind" | "id" | "at" | "dur">;

export type Block =
  | { kind: "chapter"; id: string; title: string; chapterKind: string; fixtureId: string | null; teams: string[] }
  | { kind: "card"; id: string; card: ShowCard; sources: Source[]; lines: Line[]; min: number }
  | { kind: "clip"; id: string; clip: ClipSpec; lines: Array<{ line: Line; offset: number }> }
  | { kind: "pause"; dur: number };

const GAP = 0.35;
/** Without audio: about 2.6 words a second, plus a breath. */
export const estimateSec = (text: string) => Math.max(1.2, text.split(/\s+/).filter(Boolean).length / 2.6 + 0.4);

export function lines(blocks: Block[]): Line[] {
  return blocks.flatMap((b) => (b.kind === "card" ? b.lines : b.kind === "clip" ? b.lines.map((l) => l.line) : []));
}

export function layout(
  blocks: Block[],
  durOf: (l: Line) => number,
  audioOf: (l: Line) => string | null,
): { cues: ShowCue[]; chapters: ShowChapter[]; durationSec: number } {
  const cues: ShowCue[] = [];
  const chapters: Array<Omit<ShowChapter, "dur">> = [];
  let t = 0;
  let speechFree = 0;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const speak = (l: Line, from: number) => {
    const at = Math.max(from, speechFree);
    const dur = durOf(l);
    cues.push({
      kind: "speech",
      id: l.id,
      at: r2(at),
      dur: r2(dur),
      speaker: l.speaker,
      text: l.text,
      label: l.label,
      audioUrl: audioOf(l),
      sources: l.sources,
    });
    speechFree = at + dur + GAP;
    return at + dur;
  };
  for (const b of blocks) {
    if (b.kind === "chapter") {
      chapters.push({
        id: b.id,
        title: b.title,
        at: r2(t),
        kind: b.chapterKind,
        fixtureId: b.fixtureId,
        teams: b.teams,
      });
      continue;
    }
    if (b.kind === "pause") {
      t += b.dur;
      continue;
    }
    if (b.kind === "card") {
      let end = t + b.min;
      let from = t + GAP;
      for (const l of b.lines) {
        const done = speak(l, from);
        from = done + GAP;
        end = Math.max(end, done + 0.5);
      }
      cues.push({ kind: "card", id: b.id, at: r2(t), dur: r2(end - t), card: b.card, sources: b.sources });
      t = end;
      continue;
    }
    const dur = (b.clip.toTick - b.clip.fromTick) / b.clip.tickRate / b.clip.rate;
    cues.push({ kind: "clip", id: b.id, at: r2(t), dur: r2(dur), ...b.clip });
    for (const { line, offset } of b.lines) speak(line, t + Math.max(0, offset));
    t += dur;
  }
  const total = Math.max(t, speechFree - GAP);
  const out: ShowChapter[] = chapters.map((c, i) => ({
    ...c,
    dur: r2(Math.max(0.5, (chapters[i + 1]?.at ?? total) - c.at)),
  }));
  return { cues, chapters: out, durationSec: r2(total) };
}
