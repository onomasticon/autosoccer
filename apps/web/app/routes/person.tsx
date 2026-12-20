import type { PersonProfile } from "@autosoccer/contracts";
import { Link } from "react-router";
import { FollowToggle } from "../components/FollowToggle";
import { ModelMark } from "../components/ModelMark";
import { PersonBackground, PersonRelationships, PersonRoles } from "../components/PersonBackground";
import { RouteError } from "../components/RouteError";
import { SectionHeader } from "../components/SectionHeader";
import { apiOr404 } from "../lib/api.server";
import { seo } from "../lib/seo";
import type { Route } from "./+types/person";

export async function loader({ params }: Route.LoaderArgs) {
  return apiOr404<PersonProfile>(`/api/v1/people/${encodeURIComponent(params.slug)}`);
}

export const meta: Route.MetaFunction = ({ data }) =>
  data
    ? seo(
        data.name,
        data.kind === "ai"
          ? `${data.name}, an AI manager in Auto Soccer${data.model ? ` running on ${data.model.name}` : ""}: roles and own words.`
          : `${data.name}: background, clubs and relationships in Auto Soccer.`,
      )
    : seo("Person not found");

export default function PersonPage({ loaderData: p }: Route.ComponentProps) {
  const now = p.roles.find((r) => r.current);
  const playerId = p.roles.find((r) => r.link.playerId)?.link.playerId;
  return (
    <div className="space-y-8">
      <header className="card-surface p-6 sm:p-8" data-testid="person-header">
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-violet">
          {p.kind === "ai"
            ? "AI manager"
            : now
              ? now.role === "player"
                ? "Player"
                : now.role === "agent"
                  ? "Agent"
                  : (now.title ?? now.role)
              : "Former player"}
        </p>
        <h1 className="font-display text-5xl font-extrabold uppercase italic leading-none">{p.name}</h1>
        <div className="mt-3">
          <FollowToggle kind="person" slug={p.slug} name={p.name} />
        </div>
        {now?.team && (
          <p className="mt-2 font-semibold">
            <Link to={`/teams/${now.team.slug}`} className="underline underline-offset-4 hover:text-violet-deep">
              {now.team.name}
            </Link>
          </p>
        )}
        {p.kind === "ai" && p.model && (
          <p className="mt-3 flex flex-wrap items-center gap-2 text-sm" data-testid="person-model">
            Runs on <ModelMark model={p.model} variant="label" size={14} className="font-semibold" />
            <span className="text-muted-text">({p.model.providerName})</span>
          </p>
        )}
        {playerId && (
          <p className="mt-3 text-sm">
            <Link to={`/players/${playerId}`} className="underline underline-offset-4">
              Career, ratings and goals
            </Link>
          </p>
        )}
      </header>
      <div className="grid gap-8 lg:grid-cols-12">
        <div className="space-y-8 lg:col-span-7">
          {p.persona && (
            <section aria-labelledby="background">
              <SectionHeader id="background" title="Background" meta="Fictional" />
              <PersonBackground person={p} />
            </section>
          )}
          {p.kind === "ai" && (
            <section aria-labelledby="own-words">
              <SectionHeader id="own-words" title="In its own words" meta="AI-written" />
              <div className="card-surface space-y-3 p-5 text-sm" data-testid="person-own-words">
                <p className="text-xs text-muted-text">
                  The league doesn't invent a life story for an AI manager. This is what the model itself wrote when it
                  founded the club.
                </p>
                {p.ownWords ? (
                  <>
                    <blockquote className="border-l-4 border-dashed border-violet pl-3 italic">
                      “{p.ownWords.persona}”
                    </blockquote>
                    <blockquote className="border-l-4 border-dashed border-violet pl-3 italic">
                      “{p.ownWords.philosophy}”
                    </blockquote>
                  </>
                ) : (
                  <p className="text-muted-text">No founding words on record for this manager.</p>
                )}
              </div>
            </section>
          )}
        </div>
        <aside className="space-y-8 lg:col-span-5" aria-label={`${p.name}: roles and relationships`}>
          <section aria-labelledby="roles">
            <SectionHeader id="roles" title="Roles" meta="From the record" />
            <PersonRoles roles={p.roles} />
          </section>
          {p.relationships.length > 0 && (
            <section aria-labelledby="relationships">
              <SectionHeader id="relationships" title="People" />
              <PersonRelationships relationships={p.relationships} />
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

export function ErrorBoundary() {
  return <RouteError what="Person" />;
}
