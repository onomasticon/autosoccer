/**
 * Players' fictional backgrounds (persona/1, cast/1). Generated once from a fixed seed (the
 * player's id), so the same player always gets the same background and a retried sync never rerolls
 * one. Backgrounds cover life before the league only: they never claim a result, a transfer, a
 * contract or anything else the league records, so they can't contradict the record.
 *
 * Towns are fictional. Nothing here names a real club, person, brand or AI model.
 */
import { createHash } from "node:crypto";
import { COMMUNICATION_STYLES, PERSONA_VERSION, type Persona } from "@autosoccer/contracts";

/** A deterministic stream of numbers in [0, 1) from a seed. */
export function stream(seed: string) {
  let block = 0;
  let buf: Buffer = Buffer.alloc(0);
  let at = 0;
  return () => {
    if (at + 4 > buf.length) {
      buf = createHash("sha256").update(`${seed}:${block++}`).digest();
      at = 0;
    }
    const v = buf.readUInt32BE(at) / 2 ** 32;
    at += 4;
    return v;
  };
}

const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
function pickN<T>(r: () => number, xs: readonly T[], n: number): T[] {
  const pool = [...xs];
  const out: T[] = [];
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(r() * pool.length), 1)[0]!);
  return out;
}

export const HOMETOWNS = [
  "Ashby Fen",
  "Brindlemoor",
  "Carrow Quay",
  "Dunmere",
  "Eastwick Sands",
  "Fallowmouth",
  "Gorsefield",
  "Harrowgate Low",
  "Islip Reach",
  "Kettlewater",
  "Larkhollow",
  "Millbeck",
  "Northcote Rise",
  "Orrin Bay",
  "Pellham Cross",
  "Quarrystone",
  "Redmarsh",
  "Saltcombe",
  "Thornbury Vale",
  "Upton Marr",
  "Wexley Docks",
  "Yarrowby",
  "Coldharbour Ley",
  "Stilling Heath",
] as const;

const UPBRINGING = [
  "grew up above the family bakery, up before dawn most mornings",
  "the youngest of five, always playing with older siblings' friends",
  "raised by a grandparent who drove them to every training session",
  "moved towns four times before turning twelve",
  "grew up on an estate where the only flat ground was a car park",
  "the child of two schoolteachers who wanted a university place first",
  "spent summers working on a cousin's fishing boat",
  "grew up in a flat that overlooked the town's floodlit pitch",
  "raised in a big, loud household where every argument ended in a kickabout",
  "an only child who practised alone against a garage door for hours",
  "grew up between two languages and two sets of grandparents",
  "the first in the family to take sport seriously",
  "grew up on a farm, an hour's bus ride from the nearest club",
  "raised in a seaside town that empties every winter",
] as const;

const PATH = [
  "played futsal in a sports-hall league until sixteen",
  "was a late bloomer, overlooked until a growth spurt at seventeen",
  "came up through a small amateur club run by volunteers",
  "switched from another sport after a coach spotted their timing",
  "played street football every evening before joining any team",
  "was released by a youth side at fifteen and worked their way back",
  "captained their school side for three years running",
  "learned the game in a works team alongside much older players",
  "was talked out of quitting by a youth coach they still call every season",
  "spent two seasons on an amateur bench before a first start",
  "trained with a beach-football group through their teens",
  "was scouted at a regional trial they only attended to keep a friend company",
] as const;

const MOTIVATIONS = [
  "making the family proud",
  "proving an old coach wrong",
  "being the one teammates rely on in big moments",
  "the pure joy of playing",
  "financial security for the people back home",
  "being remembered by supporters",
  "getting better every single week",
  "winning, above everything else",
  "representing where they come from",
  "a quiet, steady career without drama",
  "being part of a close dressing room",
  "playing an attractive, attacking game",
  "earning respect from rivals",
  "never letting a setback define them",
] as const;

const AMBITIONS = [
  "lift a league title",
  "captain a club",
  "become a one-club legend",
  "play for the biggest club in the league",
  "finish a season as top scorer",
  "coach young players one day",
  "go a whole season without missing a match",
  "become a pundit when their playing days end",
  "win a title in their hometown colours",
  "help a small club punch above its weight",
  "earn a long contract and settle down",
  "be named in the league's best side",
] as const;

/** Tone only: a line in their voice, never shown as something they said. */
const VOICE: Record<(typeof COMMUNICATION_STYLES)[number], string> = {
  "plain-spoken": "Says what they mean in as few words as possible.",
  guarded: "Gives little away and chooses every word carefully.",
  joker: "Reaches for a joke first, especially when things go badly.",
  philosopher: "Turns a simple question into a reflection on the game.",
  firebrand: "Speaks with heat and rarely hides frustration.",
  diplomat: "Credits everyone and avoids picking fights in public.",
  deadpan: "Delivers big moments flatly, which makes them funnier.",
  storyteller: "Answers with an anecdote, usually from back home.",
};

const dim = (r: () => number) => Math.round(Math.min(100, Math.max(0, (r() + r() + r()) * 33.4)));

/** A player's background from their seed. Same seed, same background. */
export function personaFor(seed: string): Persona {
  const r = stream(`persona/1:${seed}`);
  const style = pick(r, COMMUNICATION_STYLES);
  return {
    version: PERSONA_VERSION,
    hometown: pick(r, HOMETOWNS),
    upbringing: pick(r, UPBRINGING),
    pathIntoGame: pick(r, PATH),
    motivations: pickN(r, MOTIVATIONS, r() < 0.5 ? 2 : 3),
    ambitions: pickN(r, AMBITIONS, r() < 0.6 ? 1 : 2),
    personality: {
      temperament: dim(r),
      ambition: dim(r),
      loyalty: dim(r),
      sociability: dim(r),
      composure: dim(r),
    },
    communicationStyle: style,
    voiceNote: VOICE[style],
  };
}

/** A URL slug for a person: their name and a short stable suffix from their seed. */
export function personSlug(name: string, seed: string): string {
  const base =
    name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "person";
  return `${base}-${createHash("sha256").update(seed).digest("hex").slice(0, 6)}`;
}
