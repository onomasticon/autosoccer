/**
 * Club founding (#95): the charter a founder model submits, and how the platform publishes it.
 * The charter is the founder's own declaration (culture, philosophy) and is kept separate from
 * anything observed later about how the club actually behaves.
 */
import { z } from "zod";
import { BrandSpec } from "./brand.ts";
import { Slug, Timestamp } from "./common.ts";
import { Team } from "./domain.ts";

const text = (min: number, max: number) => z.string().trim().min(min).max(max);

export const FoundingCharter = z.object({
  name: text(3, 32).describe("the club's name"),
  shortName: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .describe("3 capital letters, unique in the league"),
  nickname: text(2, 32),
  city: text(2, 32).describe("the club's fictional home town"),
  stadium: text(3, 48),
  motto: text(2, 80),
  culture: text(10, 400).describe("the culture the founder declares for the club"),
  philosophy: text(10, 400).describe("how the club wants to play"),
  recruitment: text(10, 400).describe("how the club wants to find and develop players"),
  brand: BrandSpec,
});
export type FoundingCharter = z.infer<typeof FoundingCharter>;

export const FoundingSubmission = z.object({
  round: z.number().int().positive(),
  accepted: z.boolean(),
  reasons: z.array(z.string()),
  submittedAt: z.string(),
});

export const CharterResponse = z.object({
  team: z.object({ slug: Slug, name: z.string() }),
  league: z.object({ slug: Slug, name: z.string() }),
  /** Exactly as founded; never edited. Later identity changes are dated separately. */
  charter: FoundingCharter,
  founder: z.object({
    /** Registry slug of the model that founded and runs the club. */
    model: z.string(),
    provider: z.string(),
    /** offline: a deterministic stand-in made the submission, not a model. */
    live: z.boolean(),
  }),
  foundedAt: z.string(),
  submissions: z.array(FoundingSubmission),
  /** The club's crest and kits as rendered by the platform's shared renderer. */
  assets: z.object({ crestSvg: z.string(), homeKitSvg: z.string(), awayKitSvg: z.string() }),
});
export type CharterResponse = z.infer<typeof CharterResponse>;

/**
 * How a league began (inaugural/1), for its public page: every invited founder with its exact model
 * identity, what became of it, and the recruitment that built the squads. Facts from the official
 * records only: no prompts, no rejected charters' contents, no unsuccessful offers.
 */
export const LeagueFounding = z.object({
  rule: z.string(),
  opensAt: Timestamp,
  /** Founding rounds the rules scheduled, and the rounds actually held (more when the league added some). */
  rounds: z.object({ scheduled: z.number().int().positive(), held: z.number().int().nonnegative() }).optional(),
  founders: z.array(
    z.object({
      model: z.object({
        slug: z.string(),
        /** The model's maker (e.g. "anthropic", "openai", "mistral"). */
        provider: z.string(),
        /** The exact id sent to the API. */
        apiModelId: z.string(),
        route: z.enum(["direct", "openrouter"]),
        /** The OpenRouter host it is pinned to (route "openrouter" only). */
        host: z.string().nullable(),
      }),
      status: z.enum(["invited", "proposed", "founded", "awaiting", "withdrawn", "handed_over"]),
      /**
       * A handover (founding/handover): `to` on the founder that handed its club (status handed_over,
       * `team` is the club it founded); `from` on the founder that took it over.
       */
      handover: z
        .object({ from: z.string().nullable(), to: z.string().nullable(), at: Timestamp })
        .nullable()
        .optional(),
      /** Founding rounds it took part in (rejected submissions get the reasons and try again). */
      rounds: z.number().int().nonnegative(),
      /** The league round in which its charter was accepted, from the submission record. */
      acceptedRound: z.number().int().positive().nullable().optional(),
      /** Invited after founding opened, e.g. in place of a founder the league withdrew (#134). */
      joinedLate: z.boolean().optional(),
      team: Team.nullable(),
      /** Whether the charter came from the live model (false: the offline stand-in, e.g. a rehearsal). */
      live: z.boolean().nullable(),
    }),
  ),
  recruitment: z
    .object({
      rounds: z.number().int().nonnegative(),
      recruited: z.number().int().nonnegative(),
      safetyNet: z.number().int().nonnegative(),
    })
    .nullable(),
});
export type LeagueFounding = z.infer<typeof LeagueFounding>;
