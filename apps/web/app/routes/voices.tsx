import type { VoicesResponse } from "@autosoccer/contracts";
import { OutletCard } from "../components/Outlets";
import { RouteError } from "../components/RouteError";
import { SectionHeader } from "../components/SectionHeader";
import { EmptyState } from "../components/States";
import { apiOr404 } from "../lib/api.server";
import { seo } from "../lib/seo";
import type { Route } from "./+types/voices";

export async function loader() {
  return apiOr404<VoicesResponse>("/api/v1/voices");
}

export const meta: Route.MetaFunction = () =>
  seo("Voices", "Fan channels, supporter groups, podcasts and creators who follow the league.");

export default function VoicesPage({ loaderData: v }: Route.ComponentProps) {
  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <h1 className="font-display text-5xl font-extrabold uppercase italic leading-none">Voices</h1>
        <p className="max-w-2xl text-muted-text">
          The fan channels, supporter groups and creators who follow the league. They're fictional characters with their
          own loyalties and reasons to speak up: opinion is labelled as opinion, rumour as rumour, and anything they
          claim as fact links to the official record.
        </p>
      </header>
      {v.league.length === 0 && v.clubs.length === 0 && (
        <EmptyState title="No voices yet">The league's media arrives with its first season.</EmptyState>
      )}
      {v.league.length > 0 && (
        <section aria-labelledby="league-voices">
          <SectionHeader id="league-voices" title="Across the league" />
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {v.league.map((o) => (
              <OutletCard key={o.slug} o={o} />
            ))}
          </ul>
        </section>
      )}
      {v.clubs.map((c) => (
        <section key={c.team.id} aria-labelledby={`club-${c.team.slug}`}>
          <SectionHeader id={`club-${c.team.slug}`} title={c.team.name} meta="Fans and supporters" />
          <ul className="grid gap-4 sm:grid-cols-3">
            {c.outlets.map((o) => (
              <OutletCard key={o.slug} o={o} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function ErrorBoundary() {
  return <RouteError what="Voices" />;
}
