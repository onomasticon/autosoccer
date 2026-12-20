import type { PersonProfile, PersonRole, Relationship } from "@autosoccer/contracts";
import { Link } from "react-router";

const STYLE_LABEL: Record<string, string> = {
  "plain-spoken": "Plain-spoken",
  guarded: "Guarded",
  joker: "Joker",
  philosopher: "Philosopher",
  firebrand: "Firebrand",
  diplomat: "Diplomat",
  deadpan: "Deadpan",
  storyteller: "Storyteller",
};

const DIMENSIONS = [
  ["temperament", "Calm", "Fiery"],
  ["ambition", "Content", "Driven"],
  ["loyalty", "Restless", "Loyal"],
  ["sociability", "Private", "Outgoing"],
  ["composure", "Rattled", "Unflappable"],
] as const;

const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : (xs[0] ?? ""));

/** A player's fictional background (cast/1), always labelled as fiction, never as a record. */
export function PersonBackground({ person }: { person: PersonProfile }) {
  const p = person.persona;
  if (!p) return null;
  return (
    <div className="card-surface space-y-4 p-5 text-sm" data-testid="person-background">
      <p className="rounded-lg border border-dashed border-violet bg-violet/5 px-3 py-2 text-xs text-muted-text">
        Fictional background, written by the league from a fixed seed. It covers life before the league and personality
        only: everything about matches, signings and contracts comes from the official record.
      </p>
      <p>
        From <span className="font-semibold">{p.hometown}</span>. {capital(p.upbringing)}; {p.pathIntoGame}.
      </p>
      <dl className="grid gap-3 sm:grid-cols-2">
        <div>
          <dt className="text-xs font-bold uppercase tracking-wider text-muted-text">Driven by</dt>
          <dd>{capital(list(p.motivations))}</dd>
        </div>
        <div>
          <dt className="text-xs font-bold uppercase tracking-wider text-muted-text">Wants to</dt>
          <dd>{capital(list(p.ambitions))}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-xs font-bold uppercase tracking-wider text-muted-text">How they talk</dt>
          <dd>
            <span className="font-semibold">{STYLE_LABEL[p.communicationStyle] ?? p.communicationStyle}.</span>{" "}
            {p.voiceNote}
          </dd>
        </div>
      </dl>
      <ul className="space-y-2" aria-label="Personality">
        {DIMENSIONS.map(([key, low, high]) => {
          const v = p.personality[key];
          return (
            <li key={key} className="grid grid-cols-[5.5rem_1fr_5.5rem] items-center gap-2 text-xs">
              <span className="text-right text-muted-text">{low}</span>
              <span
                className="relative h-2 rounded-full bg-line"
                role="meter"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={v}
                aria-label={`${low} to ${high}`}
              >
                <span className="absolute inset-y-0 left-0 rounded-full bg-violet" style={{ width: `${v}%` }} />
              </span>
              <span className="text-muted-text">{high}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const capital = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

function roleLine(r: PersonRole): string {
  if (r.link.outlet) {
    const title = r.title ? capital(r.title) : r.role === "supporter" ? "Member" : "Host";
    return `${title}, ${r.link.outlet.name}${r.role === "supporter" && r.team ? ` (${r.team.name} supporters)` : ""}`;
  }
  if (r.role === "journalist") return "Journalist, the league's newsroom";
  if (r.title && r.role !== "player" && r.role !== "manager") {
    const where = r.team ? `, ${r.team.name}` : "";
    return `${r.role === "agent" ? `Agent, ${r.title}` : r.title}${where}${r.role === "captain" && r.from ? ` (${r.from.name})` : ""}`;
  }
  const what = r.role === "player" ? "Player" : "Manager";
  const span = r.from
    ? r.current
      ? `since ${r.from.name}`
      : r.to && r.to.slug !== r.from.slug
        ? `${r.from.name} to ${r.to.name}`
        : r.from.name
    : r.current
      ? "now"
      : "";
  return `${what}${r.team ? `, ${r.team.name}` : ""}${span ? ` (${span})` : ""}`;
}

/** Roles held over time (observed from records), newest first. */
export function PersonRoles({ roles }: { roles: PersonRole[] }) {
  if (!roles.length) return null;
  return (
    <ul className="card-surface divide-y divide-line text-sm" data-testid="person-roles">
      {roles.map((r, i) => (
        <li
          key={`${r.role}-${r.link.outlet?.slug ?? r.team?.id ?? "none"}-${i}`}
          className="flex flex-wrap items-center gap-2 px-5 py-3"
        >
          <span className={r.current ? "font-semibold" : ""}>{roleLine(r)}</span>
          {r.current && <span className="rounded bg-yellow px-1.5 py-0.5 text-xs font-bold text-ink">Now</span>}
          {r.link.playerId ? (
            <Link to={`/players/${r.link.playerId}`} className="ml-auto text-xs underline underline-offset-4">
              Career record
            </Link>
          ) : r.link.outlet ? (
            <Link to={`/voices/${r.link.outlet.slug}`} className="ml-auto text-xs underline underline-offset-4">
              Outlet
            </Link>
          ) : r.link.journalistSlug ? (
            <Link to={`/journalists/${r.link.journalistSlug}`} className="ml-auto text-xs underline underline-offset-4">
              Articles
            </Link>
          ) : r.link.teamSlug ? (
            <Link to={`/teams/${r.link.teamSlug}`} className="ml-auto text-xs underline underline-offset-4">
              Club and dugout
            </Link>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Relationships, each marked as fiction or as from the record. */
export function PersonRelationships({ relationships }: { relationships: Relationship[] }) {
  if (!relationships.length) return null;
  return (
    <ul className="card-surface divide-y divide-line text-sm" data-testid="person-relationships">
      {relationships.map((r) => (
        <li key={`${r.kind}-${r.to.slug}`} className="flex flex-wrap items-baseline gap-x-2 px-5 py-3">
          <Link to={`/people/${r.to.slug}`} className="font-semibold underline underline-offset-4">
            {r.to.name}
          </Link>
          <span>{r.note}</span>
          <span className="ml-auto text-xs text-muted-text">
            {r.source === "observed" ? "From the record" : "Fictional background"}
          </span>
        </li>
      ))}
    </ul>
  );
}
