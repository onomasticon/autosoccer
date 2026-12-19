import type { Season, StandingRow, TitleRace } from "@autosoccer/contracts";

const names = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : (xs[0] ?? ""));
const rounds = (n: number) => `${n} round${n === 1 ? "" : "s"}`;
const pts = (n: number) => `${n} point${n === 1 ? "" : "s"}`;
/** Past this many clubs still mathematically alive, the line describes the top of the table instead. */
const MAX_LISTED = 4;

/**
 * The top of the table in one clause, for a race too open to list everyone who can still win:
 * "Level at the top: A and B on 22 points, C one point back" or "A lead by 5 points from B".
 */
export function topOfTable(rows: Pick<StandingRow, "team" | "points">[]): string | null {
  const top = rows[0];
  if (!top) return null;
  const level = rows.filter((r) => r.points === top.points);
  // Chasers within one win of the lead are part of the story; further back they aren't.
  const close = rows.filter((r) => r.points < top.points && top.points - r.points <= 3).slice(0, 2);
  const behind = close.map((r) => `${r.team.name} ${pts(top.points - r.points)} back`);
  if (level.length > 1) {
    const lead =
      level.length > 3
        ? `${level.length} clubs level on ${pts(top.points)}`
        : `Level at the top: ${names(level.map((r) => r.team.name))} on ${pts(top.points)}`;
    return [lead, ...behind].join(", ");
  }
  const next = rows[1];
  if (!next) return null;
  if (!close.length) return `${top.team.name} lead by ${pts(top.points - next.points)} from ${next.team.name}`;
  return `${top.team.name} lead on ${pts(top.points)}, ${names(behind)}`;
}

/**
 * One sentence on the title race, from the table and the fixtures still to play. With `division`
 * (a lower division of a divided season) it's the race to win that division, not the title.
 */
export function raceSentence(
  race: TitleRace,
  afterRound: number,
  seasonCompleted: boolean,
  endedEarly?: Season["endedEarly"],
  division?: string,
  /** The table (of this division), leader first: lets an open race describe the top of the table. */
  rows?: Pick<StandingRow, "team" | "points">[],
): string | null {
  // Stopped part-way: nobody won it, whatever the table says.
  if (endedEarly) return division ? null : endedEarlyLine(endedEarly);
  if (!afterRound) return null;
  const prize = division ?? "the title";
  if (race.clinched) {
    if (seasonCompleted || race.roundsLeft === 0)
      return division ? `${race.clinched.name} won ${division}.` : `${race.clinched.name} are champions.`;
    return `${race.clinched.name} have won ${prize} with ${rounds(race.roundsLeft)} to spare.`;
  }
  const c = race.contenders.map((t) => t.name);
  if (c.length === 1) return null;
  const left = `${rounds(race.roundsLeft)} left`;
  if (c.length > MAX_LISTED && rows?.length) {
    const top = topOfTable(rows);
    if (top) return `${top}, with ${left}.`;
  }
  return race.contenders.length === 2
    ? `Two-horse race: only ${names(c)} can still win ${prize}, with ${left}.`
    : `${c.length} clubs can still win ${prize} (${names(c)}), with ${left}.`;
}

/** "The season ended early after round 2 of 18, with no champion." */
export function endedEarlyLine(e: NonNullable<Season["endedEarly"]>): string {
  return `The season ended early after round ${e.afterRound} of ${e.plannedRounds}, with no champion.`;
}

export function TitleRaceLine({
  race,
  afterRound,
  seasonCompleted,
  endedEarly,
  division,
  rows,
  className = "",
}: {
  race: TitleRace;
  afterRound: number;
  seasonCompleted: boolean;
  endedEarly?: Season["endedEarly"];
  /** A lower division's name: the race to win it (see raceSentence). */
  division?: string;
  rows?: Pick<StandingRow, "team" | "points">[];
  className?: string;
}) {
  const s = raceSentence(race, afterRound, seasonCompleted, endedEarly, division, rows);
  if (!s) return null;
  return (
    <p className={`flex items-start gap-2 text-sm font-semibold ${className}`}>
      <span aria-hidden className="parallelogram mt-0.5 bg-yellow px-1.5 text-xs uppercase italic">
        {division ? "Race" : "Title race"}
      </span>
      <span>{s}</span>
    </p>
  );
}
