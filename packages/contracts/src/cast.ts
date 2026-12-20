/**
 * The league's cast (cast/1, #204): a stable identity for every person in Auto Soccer, the roles
 * they hold over time and the relationships between them.
 *
 * Two kinds of information are kept apart, and every field says which it is:
 * - **Fictional background** (`persona`, `source: "seeded"` relationships): generated once by the
 *   league from a fixed seed, never from match records, and never changed by a retry. It covers life
 *   before the league (hometown, upbringing, how they came to the game) and personality. It makes no
 *   claim about anything the league records.
 * - **Observed** (`roles`, `source: "observed"` relationships): read from official records
 *   (registrations, careers, manager decisions), so it can only say what happened.
 *
 * AI managers get no invented background: the platform never writes an identity on a model's
 * behalf. Their profile carries the model and provider, and their own words (the persona and
 * philosophy the model wrote, attributed to it).
 */
import { z } from "zod";
import { Id, Slug } from "./common.ts";
import { Team, TeamModel } from "./domain.ts";

export const CAST_CONTRACT = "cast/1";
export const PERSONA_VERSION = "persona/1";

/** Personality dimensions, 0–100. Seeded fiction for players; never inferred from results. */
export const Personality = z.object({
  temperament: z.number().int().min(0).max(100).describe("0 calm … 100 fiery"),
  ambition: z.number().int().min(0).max(100).describe("0 content … 100 driven"),
  loyalty: z.number().int().min(0).max(100).describe("0 mercenary … 100 one-club"),
  sociability: z.number().int().min(0).max(100).describe("0 private … 100 gregarious"),
  composure: z.number().int().min(0).max(100).describe("0 rattled … 100 unflappable"),
});
export type Personality = z.infer<typeof Personality>;

export const COMMUNICATION_STYLES = [
  "plain-spoken",
  "guarded",
  "joker",
  "philosopher",
  "firebrand",
  "diplomat",
  "deadpan",
  "storyteller",
] as const;
export const CommunicationStyle = z.enum(COMMUNICATION_STYLES);

/** A player's fictional background (persona/1): generated once from the league's seed. */
export const Persona = z.object({
  version: z.literal(PERSONA_VERSION),
  hometown: z.string(),
  upbringing: z.string(),
  pathIntoGame: z.string().describe("how they came to the game before the league; never a league record"),
  motivations: z.array(z.string()).min(1).max(3),
  ambitions: z.array(z.string()).min(1).max(2),
  personality: Personality,
  communicationStyle: CommunicationStyle,
  /** A line in their voice, for tone only: never presented as something they said. */
  voiceNote: z.string(),
});
export type Persona = z.infer<typeof Persona>;

export const ROLES = ["player", "manager", "journalist", "creator", "supporter"] as const;
export const Role = z.enum(ROLES);
export type Role = z.infer<typeof Role>;

export const PersonRef = z.object({
  slug: Slug,
  name: z.string(),
  kind: z.enum(["person", "ai"]),
});
export type PersonRef = z.infer<typeof PersonRef>;

/** A role held over time (observed). Seasons are the first and last in it; null `to`: still held. */
export const PersonRole = z.object({
  role: Role,
  team: Team.pick({ id: true, slug: true, name: true, shortName: true }).nullable(),
  from: z.object({ slug: z.string(), name: z.string() }).nullable(),
  to: z.object({ slug: z.string(), name: z.string() }).nullable(),
  current: z.boolean(),
  /** Within an outlet: host, co-host, chair, member (media/1). */
  title: z.string().nullable().optional(),
  /** Where it lives: the player's career page, the club's dugout, an outlet or a journalist page. */
  link: z.object({
    playerId: Id.optional(),
    teamSlug: z.string().optional(),
    outlet: z.object({ slug: z.string(), name: z.string() }).optional(),
    journalistSlug: z.string().optional(),
  }),
});
export type PersonRole = z.infer<typeof PersonRole>;

export const RELATIONSHIP_KINDS = ["same-hometown", "teammate"] as const;
export const Relationship = z.object({
  to: PersonRef,
  kind: z.enum(RELATIONSHIP_KINDS),
  /** seeded: fictional background; observed: from official records. */
  source: z.enum(["seeded", "observed"]),
  note: z.string(),
});
export type Relationship = z.infer<typeof Relationship>;

export const PersonProfile = z.object({
  contract: z.literal(CAST_CONTRACT),
  slug: Slug,
  name: z.string(),
  kind: z.enum(["person", "ai"]),
  /** Players: fictional background, labelled as such. AI managers: none. */
  persona: Persona.nullable(),
  /** AI managers: the model that runs the club, always shown. */
  model: TeamModel.nullable(),
  /** AI managers: the model's own description of its club and play, attributed to it. */
  ownWords: z.object({ persona: z.string(), philosophy: z.string() }).nullable(),
  roles: z.array(PersonRole),
  relationships: z.array(Relationship),
});
export type PersonProfile = z.infer<typeof PersonProfile>;
