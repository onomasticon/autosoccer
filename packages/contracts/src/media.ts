/**
 * Independent media and supporter culture (media/1, #204). An outlet (a fan channel, a supporter
 * group's account, a podcast, an anonymous gossip account, the league's newsroom) is separate from
 * the people who host it or belong to it.
 *
 * Outlets, their hosts and members are fiction seeded by the league, with two exceptions that come
 * from the record: the newsroom's journalists are the league's disclosed AI writers, and a
 * former-player podcast is hosted by a real retired player from the league's own history.
 */
import { z } from "zod";
import { PersonRef } from "./cast.ts";
import { Slug } from "./common.ts";
import { Team } from "./domain.ts";

export const MEDIA_CONTRACT = "media/1";

export const OUTLET_KINDS = [
  "newsroom",
  "fan-channel",
  "supporter-group",
  "watchalong",
  "podcast",
  "tactics",
  "finance",
  "transfer-insider",
  "gossip",
  "satire",
] as const;
export const OutletKind = z.enum(OUTLET_KINDS);
export type OutletKind = z.infer<typeof OutletKind>;

/** What an outlet may draw on. `rumour` and `insider` are never verified. */
export const SOURCE_KINDS = ["record", "replays", "tactics", "finances", "opinion", "rumour", "insider"] as const;

export const OutletProfile = z.object({
  version: z.literal("media/1"),
  tagline: z.string(),
  format: z.object({ name: z.string(), cadence: z.string(), description: z.string() }),
  expertise: z.array(z.string()),
  sources: z.array(z.enum(SOURCE_KINDS)),
  /** Why they publish. */
  motive: z.string(),
  /** Where they stand: a supporter group's values, a creator's angle. */
  stance: z.string(),
});
export type OutletProfile = z.infer<typeof OutletProfile>;

const TeamRef = Team.pick({ id: true, slug: true, name: true, shortName: true, colors: true, crest: true });

export const OutletSummary = z.object({
  slug: Slug,
  name: z.string(),
  kind: OutletKind,
  team: TeamRef.nullable(),
  tagline: z.string(),
  reach: z.number().int().nonnegative(),
  credibility: z.number().int().min(0).max(100),
  anonymous: z.boolean(),
});
export type OutletSummary = z.infer<typeof OutletSummary>;

export const OutletMember = z.object({
  person: PersonRef,
  title: z.string(),
  /** From the record: e.g. a former player hosting a podcast. */
  note: z.string().nullable(),
});

export const OutletResponse = z.object({
  contract: z.literal(MEDIA_CONTRACT),
  outlet: OutletSummary.extend({ profile: OutletProfile }),
  members: z.array(OutletMember),
  /** consequences/1: predictions settled by the record, and what they changed (bounded). */
  trackRecord: z
    .object({
      right: z.number().int(),
      wrong: z.number().int(),
      changes: z.array(
        z.object({
          kind: z.enum(["credibility", "reach"]),
          before: z.number(),
          after: z.number(),
          outcome: z.enum(["right", "wrong"]),
          at: z.string(),
        }),
      ),
    })
    .optional(),
});
export type OutletResponse = z.infer<typeof OutletResponse>;

/** consequences/1: how a club's supporters feel this season, from its results. */
export const SupporterMoodResponse = z.object({
  contract: z.literal(MEDIA_CONTRACT),
  mood: z.enum(["delighted", "behind the team", "patient", "restless", "angry"]).nullable(),
  value: z.number().int().nullable(),
  basis: z.string().nullable(),
  /** The latest moves, newest first: what each result did. */
  history: z.array(
    z.object({
      round: z.number().int(),
      result: z.string(),
      score: z.string(),
      before: z.number(),
      after: z.number(),
      /** Selection stories still unresolved going into the match (each costs a little sentiment). */
      unresolvedStories: z.number().int(),
    }),
  ),
  /** The club's fan lore (lore/1), active first. */
  lore: z.array(z.lazy(() => LoreItem)).default([]),
});
export type SupporterMoodResponse = z.infer<typeof SupporterMoodResponse>;

/** lore/1: a cult hero (with their nickname) or a running joke, and the record it rests on. */
export const LoreItem = z.object({
  kind: z.enum(["cult-hero", "running-joke"]),
  /** The nickname, or the running joke's name. */
  title: z.string(),
  /** The recorded statement it rests on. */
  basis: z.string(),
  status: z.enum(["active", "ended"]),
  /** The player, for a cult hero. */
  subject: z.string().nullable(),
  /** The voice that started it. */
  outlet: z.object({ name: z.string(), slug: z.string() }).nullable(),
  since: z.object({ season: z.string(), round: z.number().int() }),
  endedRound: z.number().int().nullable(),
});
export type LoreItem = z.infer<typeof LoreItem>;

export const VoicesResponse = z.object({
  contract: z.literal(MEDIA_CONTRACT),
  league: z.array(OutletSummary),
  clubs: z.array(z.object({ team: TeamRef, outlets: z.array(OutletSummary) })),
});
export type VoicesResponse = z.infer<typeof VoicesResponse>;
