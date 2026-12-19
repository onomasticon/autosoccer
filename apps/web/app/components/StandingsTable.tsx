import type { StandingRow, StandingsResponse } from "@autosoccer/contracts";
import { Link } from "react-router";
import { ModelMark } from "./ModelMark";
import { EmptyState, Loading, Skeleton } from "./States";
import { TeamBadge } from "./TeamBadge";
import { TitleRaceLine } from "./TitleRace";

const FORM_STYLE = { W: "bg-violet text-white", D: "bg-line text-ink", L: "bg-coral text-ink" } as const;
const FORM_WORD = { W: "won", D: "drew", L: "lost" } as const;

export function FormGuide({ form }: { form: StandingRow["form"] }) {
  if (!form.length) return <span className="text-muted-text">–</span>;
  return (
    <span
      role="img"
      className="inline-flex gap-1"
      aria-label={`Last ${form.length}: ${form.map((f) => FORM_WORD[f]).join(", ")}`}
    >
      {form.map((f, i) => (
        <span
          key={i}
          aria-hidden
          className={`inline-flex size-5 items-center justify-center rounded text-[11px] font-bold ${FORM_STYLE[f]}`}
        >
          {f}
        </span>
      ))}
    </span>
  );
}

/**
 * Plain-words notes under a table with forfeits: who withdrew (bankrupt) and from which round, and
 * which clubs' points include walkovers. Empty when nothing was forfeited.
 */
export function forfeitNotes(rows: readonly StandingRow[]): string[] {
  const notes = rows
    .filter((r) => r.withdrawn)
    .map(
      (r) =>
        `${r.team.name} withdrew before round ${r.withdrawn!.round} (bankrupt): placed last, no prize, remaining fixtures awarded to their opponents.`,
    );
  const wo = rows.filter((r) => (r.walkovers ?? 0) > 0);
  if (wo.length)
    notes.push(
      `Includes walkovers (3 points each, no goals): ${wo.map((r) => `${r.team.name} ${r.walkovers}`).join(", ")}.`,
    );
  return notes;
}

export interface StandingsTableProps {
  rows: StandingRow[] | null;
  caption: string;
  /** Homepage variant: P, GD, Pts only. */
  compact?: boolean;
  loading?: boolean;
  highlightTeamId?: string;
  /** Render without its own card (inside a Panel). */
  bare?: boolean;
  /** Last season's champions, marked "Holders". */
  holdersTeamId?: string | null;
  /** A division's table: how many clubs at the top go up, and at the bottom go down, at the season's end. */
  promoted?: number;
  relegated?: number;
}

export function StandingsTable({
  rows,
  caption,
  compact = false,
  loading = false,
  highlightTeamId,
  bare = false,
  holdersTeamId = null,
  promoted = 0,
  relegated = 0,
}: StandingsTableProps) {
  if (loading)
    return (
      <Loading label="Loading table">
        <div className="card-surface space-y-3 p-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-6 w-full" />
          ))}
        </div>
      </Loading>
    );
  if (!rows?.length) return <EmptyState title="No table yet">Standings appear after the first results.</EmptyState>;
  const num = `tabular px-2 py-2.5 text-right ${compact ? "font-semi text-[1.05rem] font-semibold" : ""}`;
  const wdl = "hidden sm:table-cell";
  const notes = forfeitNotes(rows);
  const zone = (r: StandingRow): "up" | "down" | null =>
    r.position <= promoted ? "up" : r.position > rows.length - relegated ? "down" : null;
  return (
    <div className={`${bare ? "" : "card-surface"} relative overflow-x-auto`} data-testid="standings-table">
      <table
        className={`w-full min-w-[18rem] text-sm ${compact ? "border-separate border-spacing-0" : "border-collapse"}`}
      >
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr
            className={`border-b border-line text-left font-bold uppercase tracking-wider text-muted-text ${compact ? "font-semi text-[13px]" : "text-[11px]"}`}
          >
            <th scope="col" className="w-10 px-3 py-2 text-right">
              <abbr title="Position">#</abbr>
            </th>
            <th scope="col" className="px-2 py-2">
              Team
            </th>
            <th scope="col" className="px-2 py-2 text-right">
              <abbr title="Played">P</abbr>
            </th>
            <th scope="col" className={`${wdl} px-2 py-2 text-right`}>
              <abbr title="Won">W</abbr>
            </th>
            <th scope="col" className={`${wdl} px-2 py-2 text-right`}>
              <abbr title="Drawn">D</abbr>
            </th>
            <th scope="col" className={`${wdl} px-2 py-2 text-right`}>
              <abbr title="Lost">L</abbr>
            </th>
            {!compact && (
              <>
                <th scope="col" className="hidden px-2 py-2 text-right md:table-cell">
                  <abbr title="Goals for">GF</abbr>
                </th>
                <th scope="col" className="hidden px-2 py-2 text-right md:table-cell">
                  <abbr title="Goals against">GA</abbr>
                </th>
              </>
            )}
            <th scope="col" className="px-2 py-2 text-right">
              <abbr title="Goal difference">GD</abbr>
            </th>
            <th scope="col" className="px-3 py-2 text-right">
              <abbr title="Points">Pts</abbr>
            </th>
            {!compact && (
              <th scope="col" className="hidden px-3 py-2 lg:table-cell">
                Form
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const leader = r.position === 1 && r.played > 0 && !r.withdrawn;
            const mine = r.team.id === highlightTeamId;
            const out = r.withdrawn ?? null;
            const moving = zone(r);
            return (
              <tr
                key={r.team.id}
                className={`${
                  compact
                    ? `[&>*]:border-line [&:not(:last-child)>*]:border-b ${leader ? "[&>*:first-child]:rounded-l-lg [&>*:last-child]:rounded-r-lg [&>*]:border-transparent [&>*]:bg-yellow/55" : ""}`
                    : `border-b border-line last:border-0 ${leader ? "bg-yellow/45" : ""}`
                } ${mine ? "outline-2 -outline-offset-2 outline-violet" : ""} ${out ? "text-muted-text" : ""}`}
                aria-current={mine ? "true" : undefined}
              >
                <td
                  className={`tabular px-3 py-2.5 text-right font-bold ${compact ? "font-semi text-lg" : ""} ${
                    moving === "up"
                      ? "shadow-[inset_4px_0_0_var(--color-violet)]"
                      : moving === "down"
                        ? "shadow-[inset_4px_0_0_var(--color-coral)]"
                        : ""
                  }`}
                  data-zone={moving ?? undefined}
                >
                  {r.position}
                  {moving && (
                    <span className="sr-only">{moving === "up" ? " (promotion place)" : " (relegation place)"}</span>
                  )}
                  {leader && <span className="sr-only"> (leader)</span>}
                </td>
                <th scope="row" className="px-2 py-2 text-left font-semibold">
                  <Link to={`/teams/${r.team.slug}`} className="flex items-center gap-2 hover:underline">
                    <TeamBadge team={r.team} size="sm" decorative />
                    {compact ? (
                      <>
                        <span
                          className="min-w-0 max-w-[9rem] truncate font-semi text-base font-bold xl:max-w-[10.5rem]"
                          title={r.team.name}
                        >
                          {r.team.name}
                        </span>
                        <ModelMark model={r.team.model} variant="icon" />
                      </>
                    ) : (
                      <span className="flex min-w-0 flex-col leading-tight">
                        <span className="truncate">{r.team.name}</span>
                        <ModelMark
                          model={r.team.model}
                          variant="short"
                          size={12}
                          className="text-[11px] font-normal text-muted-text"
                        />
                      </span>
                    )}
                    {leader && !compact && (
                      <span aria-hidden className="rounded bg-yellow px-1 text-[10px] font-bold uppercase text-ink">
                        Top
                      </span>
                    )}
                    {out && (
                      <span
                        className="shrink-0 rounded bg-coral px-1 text-[10px] font-bold uppercase text-ink"
                        title={`Withdrew before round ${out.round}: bankrupt`}
                      >
                        Withdrawn<span className="sr-only"> before round {out.round}, bankrupt</span>
                      </span>
                    )}
                    {holdersTeamId === r.team.id && (
                      <span
                        className="rounded border border-violet px-1 text-[10px] font-bold uppercase text-violet-deep"
                        title="Last season's champions"
                      >
                        Holders
                      </span>
                    )}
                  </Link>
                </th>
                <td className={num}>{r.played}</td>
                <td className={`${num} ${wdl}`}>{r.won}</td>
                <td className={`${num} ${wdl}`}>{r.drawn}</td>
                <td className={`${num} ${wdl}`}>{r.lost}</td>
                {!compact && (
                  <>
                    <td className={`${num} hidden md:table-cell`}>{r.goalsFor}</td>
                    <td className={`${num} hidden md:table-cell`}>{r.goalsAgainst}</td>
                  </>
                )}
                <td className={num}>{r.goalDifference > 0 ? `+${r.goalDifference}` : r.goalDifference}</td>
                <td
                  className={`tabular px-3 py-2.5 text-right text-lg font-extrabold ${compact ? "font-semi" : "font-display"}`}
                >
                  {r.points}
                </td>
                {!compact && (
                  <td className="hidden px-3 py-2 lg:table-cell">
                    <FormGuide form={r.form} />
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {(promoted > 0 || relegated > 0) && (
        <p className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line px-3 py-2 text-xs text-muted-text">
          {promoted > 0 && (
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="inline-block h-3 w-1 rounded-sm bg-violet" />
              Top {promoted} promoted
            </span>
          )}
          {relegated > 0 && (
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="inline-block h-3 w-1 rounded-sm bg-coral" />
              Bottom {relegated} relegated
            </span>
          )}
        </p>
      )}
      {notes.length > 0 && (
        <ul className="space-y-1 border-t border-line px-3 py-2 text-xs text-muted-text" data-testid="forfeit-notes">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The table of a season: one table, or one per division (divisions/1), each with its title race line
 * and its promotion and relegation places.
 */
export function SeasonStandings({
  standings,
  compact = false,
  holdersTeamId = null,
  highlightTeamId,
  headingLevel = 2,
}: {
  standings: Pick<StandingsResponse, "season" | "rows" | "race" | "afterRound" | "divisions">;
  compact?: boolean;
  holdersTeamId?: string | null;
  highlightTeamId?: string;
  headingLevel?: 2 | 3;
}) {
  const { season, rows, race, afterRound, divisions } = standings;
  const done = season.status === "completed";
  const caption = `${season.name} league table${afterRound ? ` after round ${afterRound}` : ""}`;
  if (!divisions?.length)
    return (
      <div className="space-y-3">
        <TitleRaceLine
          race={race}
          afterRound={afterRound}
          seasonCompleted={done}
          endedEarly={season.endedEarly}
          rows={rows}
          className={compact ? "px-2" : ""}
        />
        <StandingsTable
          rows={rows}
          caption={caption}
          compact={compact}
          bare={compact}
          holdersTeamId={holdersTeamId}
          highlightTeamId={highlightTeamId}
        />
      </div>
    );
  const H = headingLevel === 2 ? "h2" : "h3";
  return (
    <div className={compact ? "space-y-4" : "space-y-8"}>
      {divisions.map((d) => (
        <section key={d.division} aria-labelledby={`division-${d.division}`} className="space-y-2">
          <H
            id={`division-${d.division}`}
            className={`font-display font-extrabold uppercase italic ${compact ? "px-2 text-lg" : "text-2xl"}`}
          >
            {d.name}
          </H>
          <TitleRaceLine
            race={d.race}
            afterRound={afterRound}
            seasonCompleted={done}
            endedEarly={season.endedEarly}
            division={d.division > 1 ? d.name : undefined}
            rows={rows.filter((r) => r.division === d.division)}
            className={compact ? "px-2" : ""}
          />
          <StandingsTable
            rows={rows.filter((r) => r.division === d.division)}
            caption={`${d.name}, ${caption}`}
            compact={compact}
            bare={compact}
            holdersTeamId={holdersTeamId}
            highlightTeamId={highlightTeamId}
            promoted={d.promoted}
            relegated={d.relegated}
          />
        </section>
      ))}
    </div>
  );
}
