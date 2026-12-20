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

export const ROLES = [
  "player",
  "manager",
  "journalist",
  "creator",
  "supporter",
  "owner",
  "director",
  "assistant",
  "scout",
  "academy",
  "captain",
  "agent",
  "official",
] as const;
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
    leagueSlug: z.string().optional(),
  }),
});
export type PersonRole = z.infer<typeof PersonRole>;

export const RELATIONSHIP_KINDS = ["same-hometown", "teammate", "represented-by", "represents"] as const;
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

/**
 * The people around a club and a league (#204). They advise, expect and enforce; they never decide.
 * The AI manager picks the side and the tactics, and the league's rules are authoritative.
 */
export const CLUB_STAFF = ["owner", "director", "assistant", "scout", "academy"] as const;
export type ClubStaffRole = (typeof CLUB_STAFF)[number];
export const LEAGUE_OFFICIALS = ["commissioner", "referee", "disciplinary", "finance", "players-rep"] as const;
export type LeagueOfficial = (typeof LEAGUE_OFFICIALS)[number];

export const RoleBrief = z.object({
  /** What they're responsible for. */
  responsibility: z.string(),
  /** What they can see: never more than the record and their club's own information. */
  access: z.string(),
  /** What they want, which is why their advice can pull against the manager's. */
  incentive: z.string(),
});
export type RoleBrief = z.infer<typeof RoleBrief>;

/** A staff member's advice for the club's next decision, read from the record (staff/1). */
export const Advice = z.object({
  text: z.string(),
  /** Where it comes from (standings, a match, a scorer list), so readers can check it. */
  basis: z.string(),
  matchId: Id.nullable(),
});
export type Advice = z.infer<typeof Advice>;

export const StaffMember = z.object({
  person: PersonRef,
  role: z.enum(["owner", "director", "assistant", "scout", "academy", "captain"]),
  title: z.string(),
  brief: RoleBrief,
  advice: Advice.nullable(),
  /** The captain's playing record link. */
  playerId: Id.nullable(),
});
export type StaffMember = z.infer<typeof StaffMember>;

export const ClubStaffResponse = z.object({
  contract: z.literal(CAST_CONTRACT),
  staff: z.array(StaffMember),
  /** Always shown with the advice: who actually decides. */
  note: z.string(),
});
export type ClubStaffResponse = z.infer<typeof ClubStaffResponse>;

export const Official = z.object({
  person: PersonRef,
  role: z.enum(["official", "agent"]),
  title: z.string(),
  brief: RoleBrief,
  /** Agents: how many current players they represent. */
  clients: z.number().int().nullable(),
});
export type Official = z.infer<typeof Official>;

export const LeagueCastResponse = z.object({
  contract: z.literal(CAST_CONTRACT),
  league: z.object({ slug: Slug, name: z.string() }),
  officials: z.array(Official),
});
export type LeagueCastResponse = z.infer<typeof LeagueCastResponse>;
