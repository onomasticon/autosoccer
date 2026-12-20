// @vitest-environment jsdom
import type { PersonProfile } from "@autosoccer/contracts";
import { cleanup, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { PersonBackground, PersonRelationships, PersonRoles } from "./PersonBackground";

afterEach(cleanup);

function renderIn(ui: React.ReactNode) {
  return render(<RouterProvider router={createMemoryRouter([{ path: "/", element: ui }])} />);
}

const person: PersonProfile = {
  contract: "cast/1",
  slug: "ada-ashdown-1a2b3c",
  name: "Ada Ashdown",
  kind: "person",
  persona: {
    version: "persona/1",
    hometown: "Saltcombe",
    upbringing: "raised in a seaside town that empties every winter",
    pathIntoGame: "played futsal in a sports-hall league until sixteen",
    motivations: ["making the family proud", "the pure joy of playing"],
    ambitions: ["captain a club"],
    personality: { temperament: 20, ambition: 80, loyalty: 65, sociability: 40, composure: 90 },
    communicationStyle: "deadpan",
    voiceNote: "Delivers big moments flatly, which makes them funnier.",
  },
  model: null,
  ownWords: null,
  roles: [
    {
      role: "player",
      team: { id: "00000000-0000-4000-8000-000000000002", slug: "vesper-bay", name: "Vesper Bay", shortName: "VBY" },
      from: { slug: "s-2", name: "Season 2" },
      to: null,
      current: true,
      link: { playerId: "00000000-0000-4000-8000-000000000009" },
    },
    {
      role: "player",
      team: {
        id: "00000000-0000-4000-8000-000000000001",
        slug: "harbour-city",
        name: "Harbour City",
        shortName: "HBC",
      },
      from: { slug: "s-1", name: "Season 1" },
      to: { slug: "s-1", name: "Season 1" },
      current: false,
      link: { playerId: "00000000-0000-4000-8000-000000000009" },
    },
  ],
  relationships: [
    {
      to: { slug: "bram-brennick-000001", name: "Bram Brennick", kind: "person" },
      kind: "teammate",
      source: "observed",
      note: "Teammates for 2 seasons at Vesper Bay.",
    },
    {
      to: { slug: "cleo-dart-000002", name: "Cleo Dart", kind: "person" },
      kind: "same-hometown",
      source: "seeded",
      note: "Both grew up in Saltcombe.",
    },
  ],
};

describe("people (cast/1)", () => {
  it("labels the background as fiction and reads as prose", () => {
    renderIn(<PersonBackground person={person} />);
    const el = screen.getByTestId("person-background");
    expect(el.textContent).toContain("Fictional background");
    expect(el.textContent).toContain(
      "From Saltcombe. Raised in a seaside town that empties every winter; played futsal in a sports-hall league until sixteen.",
    );
    expect(el.textContent).toContain("Making the family proud and the pure joy of playing");
    expect(screen.getAllByRole("meter")).toHaveLength(5);
  });

  it("shows roles from the record and marks each relationship's source", () => {
    renderIn(
      <>
        <PersonRoles roles={person.roles} />
        <PersonRelationships relationships={person.relationships} />
      </>,
    );
    const roles = screen.getByTestId("person-roles").textContent!;
    expect(roles).toContain("Player, Vesper Bay (since Season 2)");
    expect(roles).toContain("Player, Harbour City (Season 1)");
    const rels = screen.getByTestId("person-relationships").textContent!;
    expect(rels).toContain("Teammates for 2 seasons at Vesper Bay.From the record");
    expect(rels).toContain("Both grew up in Saltcombe.Fictional background");
  });

  it("renders nothing for an AI manager, who has no invented background", () => {
    const { container } = renderIn(<PersonBackground person={{ ...person, kind: "ai", persona: null }} />);
    expect(container.querySelector("[data-testid=person-background]")).toBeNull();
  });
});
