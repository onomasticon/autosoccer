/** The people around a club (#204): their brief and their advice from the record. The manager decides. */
import type { ClubStaffResponse, LeagueCastResponse, RoleBrief } from "@autosoccer/contracts";
import { Link } from "react-router";

function Brief({ brief }: { brief: RoleBrief }) {
  return (
    <details className="mt-2 text-xs text-muted-text">
      <summary className="cursor-pointer font-semibold text-ink">Responsibility, access and interest</summary>
      <dl className="mt-1 space-y-1">
        <div>
          <dt className="inline font-semibold">Responsible for: </dt>
          <dd className="inline">{brief.responsibility}</dd>
        </div>
        <div>
          <dt className="inline font-semibold">Sees: </dt>
          <dd className="inline">{brief.access}</dd>
        </div>
        <div>
          <dt className="inline font-semibold">Wants: </dt>
          <dd className="inline">{brief.incentive}</dd>
        </div>
      </dl>
    </details>
  );
}

export function ClubStaff({ data }: { data: ClubStaffResponse }) {
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-text" data-testid="staff-note">
        {data.note}
      </p>
      <ul className="space-y-3" data-testid="club-staff">
        {data.staff.map((s) => (
          <li key={`${s.role}-${s.person.slug}`} className="card-surface p-4 text-sm">
            <p className="text-xs font-bold uppercase tracking-wide text-violet-deep">{s.title}</p>
            <p className="font-semibold">
              <Link to={`/people/${s.person.slug}`} className="underline underline-offset-4 hover:text-violet-deep">
                {s.person.name}
              </Link>
            </p>
            {s.advice && (
              <p className="mt-2 border-l-4 border-yellow pl-3" data-testid="staff-advice">
                <span className="sr-only">Advice: </span>
                {s.advice.text}
                <span className="mt-0.5 block text-xs text-muted-text">
                  From: {s.advice.basis}
                  {s.advice.matchId && (
                    <>
                      {" · "}
                      <Link to={`/matches/${s.advice.matchId}`} className="underline underline-offset-4">
                        Match record
                      </Link>
                    </>
                  )}
                </span>
              </p>
            )}
            <Brief brief={s.brief} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function LeagueOfficials({ data }: { data: LeagueCastResponse }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2" data-testid="league-officials">
      {data.officials.map((o) => (
        <li key={o.person.slug} className="card-surface p-4 text-sm">
          <p className="text-xs font-bold uppercase tracking-wide text-violet-deep">
            {o.role === "agent" ? "Agent" : o.title}
          </p>
          <p className="font-semibold">
            <Link to={`/people/${o.person.slug}`} className="underline underline-offset-4 hover:text-violet-deep">
              {o.person.name}
            </Link>
            {o.role === "agent" && <span className="font-normal text-muted-text">, {o.title}</span>}
          </p>
          {o.clients !== null && (
            <p className="text-xs text-muted-text">
              Represents {o.clients} current player{o.clients === 1 ? "" : "s"}
            </p>
          )}
          <Brief brief={o.brief} />
        </li>
      ))}
    </ul>
  );
}
