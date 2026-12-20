import type { OutletKind, OutletSummary } from "@autosoccer/contracts";
import { Link } from "react-router";
import { TeamBadge } from "./TeamBadge";

export const KIND_LABEL: Record<OutletKind, string> = {
  newsroom: "Newsroom",
  "fan-channel": "Fan channel",
  "supporter-group": "Supporter group",
  watchalong: "Watchalong",
  podcast: "Podcast",
  tactics: "Tactics",
  finance: "Finance",
  "transfer-insider": "Transfer insider",
  gossip: "Anonymous gossip",
  satire: "Satire",
};

/** A distinct mark per kind, so a fan statement never looks like a podcast or a report. */
export const KIND_STYLE: Record<OutletKind, string> = {
  newsroom: "bg-ink text-white",
  "fan-channel": "bg-coral text-ink",
  "supporter-group": "bg-yellow text-ink",
  watchalong: "bg-match-blue text-white",
  podcast: "bg-violet text-white",
  tactics: "bg-surface text-ink ring-1 ring-ink",
  finance: "bg-surface text-ink ring-1 ring-ink",
  "transfer-insider": "bg-surface text-ink ring-1 ring-coral",
  gossip: "bg-surface text-muted-text ring-1 ring-line",
  satire: "bg-yellow/40 text-ink",
};

export function KindTag({ kind }: { kind: OutletKind }) {
  return (
    <span className={`rounded px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${KIND_STYLE[kind]}`}>
      {KIND_LABEL[kind]}
    </span>
  );
}

export const formatReach = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : `${n}`);

export function OutletCard({ o }: { o: OutletSummary }) {
  return (
    <li className="card-surface flex flex-col gap-2 p-4" data-testid="outlet-card">
      <div className="flex flex-wrap items-center gap-2">
        <KindTag kind={o.kind} />
        {o.team && <TeamBadge team={o.team} size="sm" decorative />}
      </div>
      <Link
        to={`/voices/${o.slug}`}
        className="font-display text-xl font-extrabold leading-tight hover:text-violet-deep"
      >
        {o.name}
      </Link>
      <p className="text-sm text-muted-text">{o.tagline}</p>
      <p className="mt-auto text-xs text-muted-text">
        {formatReach(o.reach)} followers · credibility {o.credibility}/100{o.anonymous ? " · anonymous" : ""}
      </p>
    </li>
  );
}
