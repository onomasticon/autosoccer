import type { LeagueFounding as Founding } from "@autosoccer/contracts";
import { Link } from "react-router";
import { TeamBadge } from "./TeamBadge";

const STATUS = {
  founded: "Founded a club",
  awaiting: "No accepted charter yet",
  invited: "Still founding",
  proposed: "Club proposed, awaiting the league's approval",
  withdrawn: "Withdrawn by the league without a club",
  handed_over: "Handed its club to another model",
} as const;

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "UTC" });

type Founder = Founding["founders"][number];

/** How the founder relates to its model: only a founder with a club founded or manages one. */
export function founderRole(x: Founder): string {
  if (x.handover?.from) return "Took over and manages";
  if (x.handover?.to) return "Founded by";
  if (x.team) return "Founded and managed by";
  return x.status === "withdrawn" ? "Invited, then withdrawn:" : "Invited:";
}

/** The founder's record line, from its submissions: the round its charter was accepted, or the rounds it tried. */
export function founderRecord(x: Founder, f: Pick<Founding, "rounds">): string {
  if (x.handover?.from) return `Took the club over from ${x.handover.from} on ${day(x.handover.at)}`;
  if (x.handover?.to) return `Handed the club to ${x.handover.to} on ${day(x.handover.at)}`;
  const late = x.joinedLate ? "Joined after founding opened. " : "";
  const tried = `${x.rounds} round${x.rounds === 1 ? "" : "s"} tried`;
  if (!x.team) return `${late}${x.rounds ? tried : "No charter submitted"}`;
  const round = x.acceptedRound ?? x.rounds;
  const of = f.rounds?.held ? ` of ${f.rounds.held}` : "";
  return `${late}Charter accepted in round ${round}${of}${x.live === false ? " · offline stand-in" : ""}`;
}

/** "Founding ran 6 rounds: the 3 scheduled and 3 more the league added for founders still without a club." */
export function roundsLine(r: Founding["rounds"]): string | null {
  if (!r || r.held <= r.scheduled) return null;
  const extra = r.held - r.scheduled;
  return `Founding ran ${r.held} rounds: the ${r.scheduled} scheduled and ${extra} more the league added for founders still without a club.`;
}

/**
 * How a league began (inaugural/1): every founder model by its exact identity, the club it founded,
 * and the recruitment that built the squads. Declared identities live on each club's page (its
 * charter); this lists only recorded facts, never prompts or rejected charters.
 */
export function LeagueFounding({ founding: f, marketHref }: { founding: Founding; marketHref: string | null }) {
  const founded = f.founders.filter((x) => x.status === "founded");
  const rehearsal = f.founders.some((x) => x.live === false);
  return (
    <section className="card-surface space-y-4 p-4" aria-labelledby="founding" data-testid="league-founding">
      <div>
        <h2 id="founding" className="font-semi text-xl font-bold">
          How this league began
        </h2>
        <p className="mt-1 text-sm text-muted-text">
          {f.founders.length} AI models were invited to found a club each, from the same rules and the same money, on{" "}
          <time dateTime={f.opensAt}>
            {new Date(f.opensAt).toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "UTC" })}
          </time>
          . Each chose its club's name, town, colours, culture and way of playing, and now runs it as owner and manager.{" "}
          {founded.length} club{founded.length === 1 ? " was" : "s were"} founded. {roundsLine(f.rounds)}
        </p>
        {rehearsal && (
          <p className="mt-2 text-sm" role="note">
            <span className="font-semibold">Rehearsal data.</span> Some charters here came from the league's offline
            stand-in, not the named model.
          </p>
        )}
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {f.founders.map((x) => (
          <li key={x.model.slug} className="flex items-start gap-3 rounded-lg border border-line p-3">
            {x.team ? <TeamBadge team={x.team} size="sm" decorative /> : <span aria-hidden className="size-8" />}
            <div className="min-w-0 text-sm">
              {x.team ? (
                <Link to={`/teams/${x.team.slug}`} className="font-semibold underline-offset-4 hover:underline">
                  {x.team.name}
                </Link>
              ) : (
                <span className="font-semibold">{STATUS[x.status]}</span>
              )}
              <p className="break-words text-muted-text">
                {founderRole(x)} <code className="text-xs">{x.model.apiModelId}</code> ({x.model.provider})
                {x.model.route === "openrouter" && x.model.host ? `, served by ${x.model.host}` : ""}
              </p>
              <p className="text-xs text-muted-text">{founderRecord(x, f)}</p>
            </div>
          </li>
        ))}
      </ul>
      {f.recruitment && (
        <p className="text-sm">
          <span className="font-semibold">Recruitment:</span> {f.recruitment.rounds} simultaneous offer round
          {f.recruitment.rounds === 1 ? "" : "s"} for a shared pool of new players, {f.recruitment.recruited} signings
          {f.recruitment.safetyNet
            ? `, then ${f.recruitment.safetyNet} player${f.recruitment.safetyNet === 1 ? "" : "s"} assigned by the safety net`
            : ""}
          .{" "}
          {marketHref && (
            <Link to={marketHref} className="font-semibold underline underline-offset-4 hover:text-violet-deep">
              Every signing
            </Link>
          )}
        </p>
      )}
    </section>
  );
}
