/**
 * The round show player (show/1): one continuous, chaptered programme. Replay clips are drawn from
 * the official replays (the same renderer as the match viewer; never synthesised), cards come from
 * the record, and every line is captioned (with audio where the edition has it). Nothing plays until
 * the viewer presses Play. Keyboard: Space/K play-pause, ←/→ 5 s, M mute, C captions, [ ] chapters.
 */
import type { ShowCard, ShowEdition, ShowSpeaker, ShowTeam } from "@autosoccer/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { onColor } from "../../lib/format";
import { aspect, drawFrame } from "../match-viewer/draw";
import { loadReplay, type ReplaySource } from "../match-viewer/replay-adapter";
import { kitColours } from "../match-viewer/view";
import { TeamBadge } from "../TeamBadge";
import { type Clip, chapterAt, clipTick, clock, nextClip, onScreen, scoreAt, speaking, startFrom } from "./timeline";

const LABELS: Record<string, string> = {
  narration: "Narration",
  commentary: "Commentary",
  opinion: "Opinion",
  analysis: "Analysis",
  prediction: "Prediction",
  interview: "Interview",
  statement: "Statement",
  satire: "Satire",
};

function useReplays() {
  const cache = useRef(new Map<string, Promise<ReplaySource>>());
  const [ready, setReady] = useState(new Map<string, ReplaySource>());
  const [failed, setFailed] = useState(new Set<string>());
  const want = useCallback((url: string) => {
    if (cache.current.has(url)) return;
    const p = loadReplay(url);
    cache.current.set(url, p);
    p.then((src) => setReady((m) => new Map(m).set(url, src))).catch(() => setFailed((s) => new Set(s).add(url)));
  }, []);
  return { ready, failed, want };
}

export function ShowPlayer({ edition, followed }: { edition: ShowEdition; followed?: string | null }) {
  const { cues, chapters, durationSec } = { ...edition, durationSec: edition.durationSec ?? 0 };
  const speakers = useMemo(
    () => new Map<string, ShowSpeaker>(edition.speakers.map((s) => [s.id, s])),
    [edition.speakers],
  );
  const [t, setT] = useState(0);
  const tRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.9);
  const [captions, setCaptions] = useState(true);
  const [transcript, setTranscript] = useState(false);
  const [resume, setResume] = useState<number | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const { ready, failed, want } = useReplays();
  const storeKey = `autosoccer.show.${edition.slug}`;

  const seek = useCallback(
    (to: number) => {
      const v = Math.min(Math.max(0, to), durationSec);
      tRef.current = v;
      setT(v);
    },
    [durationSec],
  );

  // A shared link (?t= or ?chapter=), or where this viewer left off.
  useEffect(() => {
    const from = startFrom(new URLSearchParams(window.location.search), chapters);
    if (from) seek(from);
    else {
      const saved = Number(window.localStorage.getItem(storeKey) ?? 0);
      if (saved > 5 && saved < durationSec - 5) setResume(saved);
    }
  }, [chapters, durationSec, seek, storeKey]);

  const { clip, card } = onScreen(cues, t);
  const line = speaking(cues, t);
  const clipSrc = clip ? ready.get(clip.replayUrl) : undefined;
  const buffering = playing && !!clip && !clipSrc && !failed.has(clip.replayUrl);

  // Load the clip on screen and the next one.
  useEffect(() => {
    if (clip) want(clip.replayUrl);
    const n = nextClip(cues, t);
    if (n) want(n.replayUrl);
  }, [clip, cues, t, want]);

  // The clock: advances while playing (and not waiting for a replay to load).
  useEffect(() => {
    if (!playing || buffering) return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const next = tRef.current + (now - last) / 1000;
      last = now;
      if (next >= durationSec) {
        seek(durationSec);
        setPlaying(false);
        return;
      }
      tRef.current = next;
      setT(next);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, buffering, durationSec, seek]);

  // Remember where the viewer is.
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => window.localStorage.setItem(storeKey, String(Math.floor(tRef.current))), 5000);
    return () => clearInterval(id);
  }, [playing, storeKey]);

  // Audio follows the clock: the line being spoken, at the right offset.
  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    a.muted = muted;
    a.volume = volume;
    const url = line?.audioUrl ?? null;
    if (!url || !playing || buffering) {
      a.pause();
      return;
    }
    const offset = t - line!.at;
    if (!a.src.endsWith(url)) {
      a.src = url;
      a.currentTime = Math.max(0, offset);
    } else if (Math.abs(a.currentTime - offset) > 0.35) a.currentTime = Math.max(0, offset);
    if (a.paused) void a.play().catch(() => {});
  }, [line, playing, buffering, muted, volume, t]);

  // Draw the clip's frame at the current tick.
  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!clip || !clipSrc || !canvas || !wrap) return;
    const w = wrap.clientWidth;
    const h = w / aspect(clipSrc.pitch);
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.height = `${h}px`;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const kits = kitColours(clip.home.colors, clip.away.colors);
    drawFrame(
      ctx,
      clipSrc.frameAt(clipTick(clip, t)),
      {
        pitch: clipSrc.pitch,
        playerRadius: clipSrc.playerRadius,
        colors: { home: kits.home, away: kits.away, homeText: onColor(kits.home), awayText: onColor(kits.away) },
      },
      w,
      h,
    );
  }, [clip, clipSrc, t]);

  const toggle = useCallback(() => setPlaying((p) => !p), []);
  const chapter = chapterAt(chapters, t);
  const chapterIndex = chapter ? chapters.indexOf(chapter) : -1;
  const mine = followed ? chapters.find((c) => c.teams.includes(followed)) : null;

  const onKey = (e: React.KeyboardEvent) => {
    const k = e.key.toLowerCase();
    if (k === " " || k === "k") toggle();
    else if (k === "arrowleft") seek(tRef.current - 5);
    else if (k === "arrowright") seek(tRef.current + 5);
    else if (k === "m") setMuted((m) => !m);
    else if (k === "c") setCaptions((c) => !c);
    else if (k === "[" && chapterIndex > 0) seek(chapters[chapterIndex - 1]!.at);
    else if (k === "]" && chapterIndex < chapters.length - 1) seek(chapters[chapterIndex + 1]!.at);
    else return;
    e.preventDefault();
  };

  const who = line ? speakers.get(line.speaker) : null;
  // A quote card already shows the words being read: no second copy in the caption.
  const onCard = !!line && card?.card.type === "quote" && card.card.text === line.text;
  return (
    <section aria-label={edition.title} className="space-y-3" data-testid="show-player">
      <div
        className="relative overflow-hidden rounded-3xl border-2 border-ink bg-ink text-base-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-secondary"
        role="application"
        aria-label={`${edition.title} player. Space or K plays and pauses, arrows skip 5 seconds, M mutes, C toggles subtitles, square brackets change chapter.`}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the stage takes the player's keyboard shortcuts
        tabIndex={0}
        onKeyDown={onKey}
        data-testid="show-stage"
      >
        <div ref={wrapRef} className="relative aspect-video w-full">
          {clip ? (
            <>
              <canvas
                ref={canvasRef}
                className="absolute inset-0 m-auto w-full"
                aria-label={`Replay: ${clip.home.name} v ${clip.away.name}`}
              />
              <ScoreBug clip={clip} tick={clipTick(clip, t)} />
              {clip.replay && (
                <span className="absolute right-3 top-3 rounded-full bg-accent px-3 py-1 text-xs font-bold uppercase text-ink">
                  Replay
                </span>
              )}
              {!clipSrc && (
                <p className="absolute inset-0 flex items-center justify-center text-sm" data-testid="show-buffering">
                  {failed.has(clip.replayUrl) ? "This replay couldn't be loaded." : "Loading the replay…"}
                </p>
              )}
            </>
          ) : card ? (
            <CardView card={card.card} />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center p-6 text-center">
              <div>
                <p className="font-display text-4xl font-extrabold uppercase italic">{edition.title}</p>
                <p className="mt-2 text-sm opacity-80">{clock(durationSec)} · press Play to start</p>
              </div>
            </div>
          )}
        </div>
        {captions && line && !onCard && (
          <div
            className="min-h-20 border-t border-base-100/20 bg-ink p-3 text-sm sm:absolute sm:inset-x-3 sm:bottom-3 sm:min-h-0 sm:rounded-2xl sm:border-0 sm:bg-ink/85 sm:text-base"
            aria-live="polite"
            data-testid="show-caption"
          >
            <p className="text-xs font-semibold uppercase tracking-wide opacity-80">
              {who?.name ?? line.speaker}
              {who?.affiliation ? ` · ${who.affiliation}` : ""}
              <span className="ml-2 rounded-full bg-base-100 px-2 py-0.5 text-[10px] text-ink">
                {LABELS[line.label] ?? line.label}
              </span>
            </p>
            <p className="mt-1">{line.text}</p>
          </div>
        )}
      </div>
      {/* biome-ignore lint/a11y/useMediaCaption: every line is captioned on the stage and in the transcript */}
      <audio ref={audioRef} preload="none" className="hidden" />
      <div className="card-surface flex flex-wrap items-center gap-3 p-3 text-sm">
        <button type="button" className="btn btn-primary btn-sm" onClick={toggle} data-testid="show-play">
          {playing ? "Pause" : t > 0 ? "Play" : "Play the show"}
        </button>
        <span className="tabular-nums" data-testid="show-time">
          {clock(t)} / {clock(durationSec)}
        </span>
        <label className="flex min-w-40 flex-1 items-center gap-2">
          <span className="sr-only">Seek</span>
          <input
            type="range"
            min={0}
            max={durationSec}
            step={0.5}
            value={t}
            onChange={(e) => seek(Number(e.target.value))}
            className="range range-xs w-full"
            data-testid="show-seek"
          />
        </label>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMuted((m) => !m)} aria-pressed={muted}>
          {muted ? "Unmute" : "Mute"}
        </button>
        <label className="flex items-center gap-1">
          <span className="sr-only">Volume</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => setVolume(Number(e.target.value))}
            className="range range-xs w-20"
          />
        </label>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => setCaptions((c) => !c)}
          aria-pressed={captions}
        >
          Subtitles {captions ? "on" : "off"}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => setTranscript((x) => !x)}
          aria-pressed={transcript}
        >
          Transcript
        </button>
        {resume !== null && (
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => {
              seek(resume);
              setResume(null);
            }}
          >
            Resume from {clock(resume)}
          </button>
        )}
        {mine && (
          <button type="button" className="btn btn-outline btn-sm" onClick={() => seek(mine.at)}>
            Jump to your club
          </button>
        )}
      </div>
      {!edition.voiced && (
        <p className="text-xs text-muted-text">This edition is captioned only: no voice track was produced.</p>
      )}
      <nav aria-label="Chapters" className="card-surface p-3">
        <h2 className="font-display text-lg font-bold">Chapters</h2>
        <ol className="mt-2 grid gap-1 sm:grid-cols-2" data-testid="show-chapters">
          {chapters.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => seek(c.at)}
                className={`flex w-full justify-between rounded-xl px-2 py-1 text-left hover:bg-base-300 ${chapter?.id === c.id ? "bg-base-300 font-semibold" : ""}`}
                aria-current={chapter?.id === c.id ? "true" : undefined}
              >
                <span>{c.title}</span>
                <span className="tabular-nums text-muted-text">{clock(c.at)}</span>
              </button>
              <a href={`?chapter=${c.id}`} className="sr-only">
                Link to {c.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>
      {transcript && (
        <section className="card-surface p-4 text-sm" data-testid="show-transcript">
          <h2 className="font-display text-lg font-bold">Transcript</h2>
          <ol className="mt-2 space-y-2">
            {cues
              .filter((c) => c.kind === "speech")
              .map((c) =>
                c.kind === "speech" ? (
                  <li key={c.id}>
                    <button
                      type="button"
                      className="mr-2 tabular-nums text-muted-text underline"
                      onClick={() => seek(c.at)}
                    >
                      {clock(c.at)}
                    </button>
                    <span className="font-semibold">{speakers.get(c.speaker)?.name ?? c.speaker}</span> (
                    {LABELS[c.label]}): {c.text}
                  </li>
                ) : null,
              )}
          </ol>
        </section>
      )}
    </section>
  );
}

function ScoreBug({ clip, tick }: { clip: Clip; tick: number }) {
  const s = scoreAt(clip, tick);
  return (
    <div
      className="absolute left-3 top-3 flex items-center gap-2 rounded-full bg-base-100 px-3 py-1 text-sm font-bold text-ink shadow"
      data-testid="show-scorebug"
    >
      <span>{clip.home.shortName}</span>
      <span className="tabular-nums">
        {s.home}–{s.away}
      </span>
      <span>{clip.away.shortName}</span>
    </div>
  );
}

const Crest = ({ team, size = 48 }: { team: ShowTeam; size?: number }) =>
  team.crest ? <TeamBadge team={team as never} size={size} theme="dark" /> : null;

function CardView({ card }: { card: ShowCard }) {
  // Centred with auto margins, so content taller than the stage scrolls instead of being clipped.
  const box =
    "absolute inset-0 flex flex-col items-center gap-2 overflow-y-auto p-4 text-center sm:gap-3 sm:p-6 [&>:first-child]:mt-auto [&>:last-child]:mb-auto";
  switch (card.type) {
    case "title":
      return (
        <div className={`${box} bg-gradient-to-br from-secondary to-primary`}>
          <p className="font-display text-6xl font-extrabold uppercase italic">{card.title}</p>
          <p className="text-lg font-semibold">{card.subtitle}</p>
        </div>
      );
    case "fixture":
      return (
        <div className={box}>
          <div className="flex items-center gap-4 font-display text-3xl font-bold">
            <Crest team={card.home} />
            <span>{card.home.name}</span>
            <span className="opacity-60">v</span>
            <span>{card.away.name}</span>
            <Crest team={card.away} />
          </div>
          <ul className="space-y-1 text-sm opacity-90">
            {card.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      );
    case "result":
      return (
        <div className={box}>
          <p className="text-xs font-bold uppercase tracking-widest text-accent">Full time</p>
          <div className="flex items-center gap-4 font-display text-4xl font-extrabold">
            <span>{card.home.name}</span>
            <span className="rounded-xl bg-base-100 px-3 text-ink tabular-nums">
              {card.score.home}–{card.score.away}
            </span>
            <span>{card.away.name}</span>
          </div>
          {card.scorers.length > 0 && (
            <p className="text-sm opacity-90">
              {card.scorers.map((s) => `${s.name}${s.ownGoal ? " (own goal)" : ""}`).join(", ")}
            </p>
          )}
          <Link to={`/matches/${card.matchId}`} className="text-sm underline underline-offset-4">
            Open the match
          </Link>
        </div>
      );
    case "results":
      return (
        <div className={box}>
          <p className="font-display text-2xl font-bold uppercase italic">All the results</p>
          <ul className="grid gap-1 text-sm sm:grid-cols-2">
            {card.rows.map((r) => (
              <li key={`${r.home.slug}-${r.away.slug}`} className="tabular-nums">
                {r.home.name} {r.score.home}–{r.score.away} {r.away.name}
              </li>
            ))}
          </ul>
        </div>
      );
    case "table":
      return (
        <div className={box}>
          <p className="font-display text-2xl font-bold uppercase italic">The table</p>
          <table className="w-full max-w-md text-left text-xs sm:text-sm">
            <tbody>
              {card.rows.map((r) => (
                <tr key={r.team.slug} className="border-b border-base-100/20">
                  <td className="w-8 tabular-nums">{r.position}</td>
                  <td>{r.team.name}</td>
                  <td className="w-10 text-right tabular-nums">{r.played}</td>
                  <td className="w-10 text-right tabular-nums">
                    {r.goalDifference > 0 ? `+${r.goalDifference}` : r.goalDifference}
                  </td>
                  <td className="w-10 text-right font-bold tabular-nums">{r.points}</td>
                  <td className="w-10 text-right text-xs">
                    {r.move > 0 ? `▲${r.move}` : r.move < 0 ? `▼${-r.move}` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "fixtures":
      return (
        <div className={box}>
          <p className="font-display text-2xl font-bold uppercase italic">
            {card.round ? `Round ${card.round}` : "Next up"}
          </p>
          {card.rows.length ? (
            <ul className="space-y-1 text-sm">
              {card.rows.map((r) => (
                <li key={`${r.home.slug}-${r.away.slug}`}>
                  {r.home.name} v {r.away.name}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm">{card.note}</p>
          )}
        </div>
      );
    case "missing":
      return (
        <div className={box}>
          <p className="rounded-2xl border-2 border-dashed border-base-100/60 p-4 text-sm">{card.message}</p>
        </div>
      );
    case "prediction":
    case "receipt":
      return (
        <div className={box}>
          <p className="text-xs font-bold uppercase tracking-widest text-accent">
            {card.type === "receipt" ? "Keep the Receipts" : "The call"}
          </p>
          <p className="font-display text-2xl font-bold">{card.claim}</p>
          <p className="text-sm">— {card.speaker}</p>
          {card.type === "receipt" && (
            <p
              className={`rounded-full px-3 py-1 text-sm font-bold ${card.outcome === "right" ? "bg-success text-ink" : "bg-primary text-ink"}`}
            >
              {card.outcome === "right" ? "Called it" : "Got it wrong"} · {card.result}
            </p>
          )}
          {card.postSlug && (
            <Link to={`/posts/${card.postSlug}`} className="text-sm underline underline-offset-4">
              The original post
            </Link>
          )}
        </div>
      );
    case "quote":
      return (
        <div className={box}>
          <p className="text-xs font-bold uppercase tracking-widest text-accent">{LABELS[card.label] ?? card.label}</p>
          <p className="max-w-xl text-sm sm:text-lg">{card.text}</p>
          <p className="text-sm">— {card.speaker}</p>
          {card.postSlug && (
            <Link to={`/posts/${card.postSlug}`} className="text-sm underline underline-offset-4">
              The post
            </Link>
          )}
        </div>
      );
    case "credits":
      return (
        <div className={box}>
          {card.lines.map((l) => (
            <p key={l} className="text-sm">
              {l}
            </p>
          ))}
        </div>
      );
  }
}
