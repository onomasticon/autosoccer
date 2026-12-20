/**
 * Media sync (media/1, #204): seeds the league's independent media and supporter culture, and keeps
 * the newsroom's journalists in the cast. Idempotent per seed (outlets and people are keyed by
 * seed), so repeated runs and retries add nothing new and reroll nothing.
 *
 * - Every club in a live league: one fan channel and two supporter groups with different values,
 *   each group with two named members.
 * - Every live league: a watchalong host, a former-player podcast (hosted by a real retired player
 *   from the league's history when there is one), tactics and finance creators, a transfer insider,
 *   an anonymous gossip account and a satire account.
 * - The league's newsroom: the disclosed AI journalists, as people with a journalist role.
 *
 * Everything an outlet is (its name, format, stance, audience) is fiction, and marked as such where
 * it's shown. Reach and credibility start from the seed; only recorded, bounded effects change them.
 */
import { type OutletKind, OutletProfile } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { personaFor, personSlug, stream } from "./persona.ts";

const FIRST = [
  "Ade",
  "Bryony",
  "Caspian",
  "Delphine",
  "Emeka",
  "Fenna",
  "Gideon",
  "Halima",
  "Ivo",
  "Juno",
  "Kofi",
  "Liesel",
  "Marisol",
  "Niall",
  "Odette",
  "Pavel",
  "Quentin",
  "Rosalind",
  "Soren",
  "Tamsin",
  "Umar",
  "Vesna",
  "Wilfred",
  "Xanthe",
  "Yusuf",
  "Zelda",
  "Bastian",
  "Cerys",
  "Dario",
  "Elodie",
  "Florin",
  "Greer",
  "Hamish",
  "Imogen",
] as const;
const LAST = [
  "Achterberg",
  "Blackwood",
  "Castellane",
  "Drummond",
  "Eskildsen",
  "Farrant",
  "Greaves",
  "Hollis",
  "Ingleby",
  "Jarrow",
  "Kaminski",
  "Lothian",
  "Merriweather",
  "Nakashima",
  "Okonkwo",
  "Penhaligon",
  "Quarrie",
  "Rasmussen",
  "Sallow",
  "Tremayne",
  "Underhill",
  "Varga",
  "Whitlock",
  "Yardley",
  "Zubiri",
  "Ashgrove",
  "Brannock",
  "Cotterill",
] as const;

const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const between = (r: () => number, lo: number, hi: number) => Math.round(lo + r() * (hi - lo));

export function creatorName(seed: string): string {
  const r = stream(`name/1:${seed}`);
  return `${pick(r, FIRST)} ${pick(r, LAST)}`;
}

const slugify = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

interface Club {
  id: string;
  slug: string;
  name: string;
  short_name: string;
  city: string;
  nickname: string | null;
  league_id: string;
}

interface Plan {
  seed: string;
  slug: string;
  name: string;
  kind: OutletKind;
  team_id: string | null;
  league_id: string | null;
  profile: OutletProfile;
  reach: number;
  credibility: number;
  anonymous: boolean;
  members: Array<{ seed: string; title: string; existingPersonId?: string }>;
}

const bare = (nickname: string | null, fallback: string) => (nickname ?? fallback).replace(/^the\s+/i, "");

/** A club's fan channel and two supporter groups that see the club differently. */
export function clubOutlets(c: Club): Plan[] {
  const r = stream(`media/1:club:${c.id}`);
  const nick = bare(c.nickname, c.name);
  const channel = pick(r, [
    `${c.short_name} Terrace TV`,
    `The ${nick} Report`,
    `${c.city} Till I Drop`,
    `Inside ${c.name}`,
    `${nick} Weekly`,
  ]);
  const patient = pick(r, [`${c.city} Supporters' Trust`, `The Original ${nick}`, `${c.city} Old Guard`]);
  const loud = pick(r, [`${nick} Loud Section`, `The ${c.city} End`, `${c.short_name} Ultras`]);
  const seed = (k: string) => `media/1:${c.id}:${k}`;
  return [
    {
      seed: seed("channel"),
      slug: slugify(`${channel}-${c.short_name}`),
      name: channel,
      kind: "fan-channel",
      team_id: c.id,
      league_id: c.league_id,
      profile: {
        version: "media/1",
        tagline: `A ${c.name} fan channel: reaction, rants and the odd apology.`,
        format: {
          name: "Matchday reaction",
          cadence: "after every match",
          description: "A host's reaction to the result, the team selection and what comes next.",
        },
        expertise: ["the club's form", "selection", "supporter mood"],
        sources: ["record", "replays", "opinion"],
        motive: "Building an audience among the club's supporters by saying what they're thinking first.",
        stance: `Loud, loyal and impatient: ${c.name} first, always.`,
      },
      reach: between(r, 1500, 9000),
      credibility: between(r, 40, 60),
      anonymous: false,
      members: [{ seed: seed("channel:host"), title: "host" }],
    },
    {
      seed: seed("patient"),
      slug: slugify(`${patient}-${c.short_name}`),
      name: patient,
      kind: "supporter-group",
      team_id: c.id,
      league_id: c.league_id,
      profile: {
        version: "media/1",
        tagline: `${c.name} supporters who take the long view.`,
        format: {
          name: "Fan statement",
          cadence: "when something matters",
          description: "A group statement agreed by its members, signed by the chair.",
        },
        expertise: ["the club's history", "its squad players", "academy graduates"],
        sources: ["record", "opinion"],
        motive: "Protecting what the club stands for and backing players through bad spells.",
        stance: "Patience, loyalty and the club's own people: judge a season, not a match.",
      },
      reach: between(r, 400, 2500),
      credibility: between(r, 50, 70),
      anonymous: false,
      members: [
        { seed: seed("patient:chair"), title: "chair" },
        { seed: seed("patient:member"), title: "member" },
      ],
    },
    {
      seed: seed("loud"),
      slug: slugify(`${loud}-${c.short_name}`),
      name: loud,
      kind: "supporter-group",
      team_id: c.id,
      league_id: c.league_id,
      profile: {
        version: "media/1",
        tagline: `The noisiest ${c.name} supporters, and the hardest to please.`,
        format: {
          name: "Fan statement",
          cadence: "when something matters",
          description: "A group statement agreed by its members, signed by the chair.",
        },
        expertise: ["the starting side", "results", "atmosphere"],
        sources: ["record", "opinion"],
        motive: "Demanding that the club plays its best side and goes for wins now.",
        stance: "Results now and the best players on the pitch: nothing else counts.",
      },
      reach: between(r, 600, 3500),
      credibility: between(r, 35, 55),
      anonymous: false,
      members: [
        { seed: seed("loud:chair"), title: "chair" },
        { seed: seed("loud:member"), title: "member" },
      ],
    },
  ];
}

/** League-wide creators: one of each, for a live league. */
export function leagueOutlets(league: { id: string; slug: string }, formerPlayer: string | null): Plan[] {
  const r = stream(`media/1:league:${league.id}`);
  const seed = (k: string) => `media/1:${league.id}:${k}`;
  const one = (
    k: string,
    name: string,
    kind: OutletKind,
    profile: Omit<OutletProfile, "version">,
    reach: [number, number],
    credibility: [number, number],
    members: Plan["members"],
    anonymous = false,
  ): Plan => ({
    seed: seed(k),
    slug: slugify(`${name}-${league.slug}`),
    name,
    kind,
    team_id: null,
    league_id: league.id,
    profile: { version: "media/1", ...profile },
    reach: between(r, ...reach),
    credibility: between(r, ...credibility),
    anonymous,
    members,
  });
  return [
    one(
      "watchalong",
      "Full-Time Watchalong",
      "watchalong",
      {
        tagline: "Every round, live, with whoever turns up.",
        format: {
          name: "Watchalong thread",
          cadence: "every round",
          description: "A running thread of reactions as the round's results come in.",
        },
        expertise: ["the whole round", "neutral fans"],
        sources: ["record", "opinion"],
        motive: "Being the place neutral fans gather on matchday.",
        stance: "Neutral, chaotic and in it for the drama.",
      },
      [8000, 20000],
      [45, 60],
      [{ seed: seed("watchalong:host"), title: "host" }],
    ),
    one(
      "podcast",
      "Back in My Day",
      "podcast",
      {
        tagline: "A former player on what it's really like out there.",
        format: {
          name: "Podcast excerpt",
          cadence: "weekly",
          description: "A short excerpt from the week's episode, in the host's words.",
        },
        expertise: ["the dressing room", "what players go through"],
        sources: ["record", "opinion"],
        motive: "Staying close to the game after playing, and defending players from lazy criticism.",
        stance: "Sides with players, sceptical of anyone who never played.",
      },
      [3000, 12000],
      [50, 70],
      formerPlayer
        ? [{ seed: seed("podcast:host"), title: "host", existingPersonId: formerPlayer }]
        : [{ seed: seed("podcast:host"), title: "host" }],
    ),
    one(
      "tactics",
      "The Half-Space",
      "tactics",
      {
        tagline: "Shapes, presses and the decisions behind them.",
        format: {
          name: "Analysis",
          cadence: "after rounds worth explaining",
          description: "A breakdown of one team's recorded tactics against what happened.",
        },
        expertise: ["formations", "pressing", "lineups"],
        sources: ["record", "tactics", "replays"],
        motive: "Explaining the game properly, and being right before everyone else.",
        stance: "Trusts the numbers and the recorded tactics over the noise.",
      },
      [2000, 7000],
      [60, 80],
      [{ seed: seed("tactics:host"), title: "host" }],
    ),
    one(
      "finance",
      "Balance Sheet FC",
      "finance",
      {
        tagline: "Follow the money.",
        format: {
          name: "Analysis",
          cadence: "around market windows",
          description: "A plain-language read of a club's recorded finances.",
        },
        expertise: ["wages", "transfers", "club debt"],
        sources: ["record", "finances"],
        motive: "Showing fans what the accounts say before the accounts bite.",
        stance: "Unimpressed by spending, worried about debt.",
      },
      [1000, 5000],
      [60, 80],
      [{ seed: seed("finance:host"), title: "host" }],
    ),
    one(
      "insider",
      "Window Watch",
      "transfer-insider",
      {
        tagline: "Who's moving, who's asking, who's lying.",
        format: {
          name: "Transfer talk",
          cadence: "during market windows",
          description: "What the insider says they're hearing, always marked unverified until it's on record.",
        },
        expertise: ["transfers", "contracts"],
        sources: ["record", "insider"],
        motive: "Breaking moves first; a correct call is worth a dozen wrong ones.",
        stance: "Claims sources everywhere; only the record says who was right.",
      },
      [4000, 15000],
      [30, 50],
      [{ seed: seed("insider:host"), title: "host" }],
    ),
    one(
      "gossip",
      "Tunnel Whispers",
      "gossip",
      {
        tagline: "You didn't hear it from us.",
        format: {
          name: "Rumour",
          cadence: "whenever",
          description: "Anonymous gossip, always labelled as unverified rumour.",
        },
        expertise: ["rumours"],
        sources: ["rumour"],
        motive: "Attention.",
        stance: "Nobody knows who runs it. Treat everything as rumour.",
      },
      [5000, 18000],
      [10, 30],
      [],
      true,
    ),
    one(
      "satire",
      "The Daily Nutmeg",
      "satire",
      {
        tagline: "News that isn't. Satire, clearly labelled.",
        format: {
          name: "Satire",
          cadence: "after rounds that deserve it",
          description: "Made-up headlines about real results, labelled as satire.",
        },
        expertise: ["jokes"],
        sources: ["record", "opinion"],
        motive: "Making fans laugh at their own club.",
        stance: "Nobody is safe.",
      },
      [6000, 16000],
      [40, 55],
      [{ seed: seed("satire:host"), title: "editor" }],
    ),
  ];
}

export interface MediaSyncResult {
  outlets: number;
  people: number;
  journalists: number;
}

/** Seeds outlets for live leagues and their clubs, and the newsroom's journalists. Idempotent. */
export async function syncMedia(db: Db): Promise<MediaSyncResult> {
  const out: MediaSyncResult = { outlets: 0, people: 0, journalists: 0 };
  const leagues = await db<{ id: string; slug: string }[]>`
    select l.id, l.slug from leagues l where l.status = 'active'
      and exists (select 1 from seasons s where s.league_id = l.id and s.status in ('scheduled', 'active', 'completed'))
    order by l.created_at`;
  for (const l of leagues) {
    const clubs = await db<Club[]>`
      select distinct t.id, t.slug, t.name, t.short_name, t.city, c.charter->>'nickname' as nickname, ${l.id}::uuid as league_id
      from teams t join season_teams st on st.team_id = t.id
      join seasons s on s.id = st.season_id and s.league_id = ${l.id}
      left join club_charters c on c.team_id = t.id
      where s.id = (select id from seasons where league_id = ${l.id} order by created_at desc limit 1)
      order by t.name`;
    // A retired player with the most starts in the league's history hosts the former-player podcast.
    const [former] = await db<{ person_id: string }[]>`
      select r.person_id from players p join person_roles r on r.player_id = p.id
      where p.retired_season_id is not null
      order by (select count(*) from player_registrations g where g.player_id = p.id) desc, p.created_at, p.id
      limit 1`;
    const plans = [...leagueOutlets(l, former?.person_id ?? null), ...clubs.flatMap(clubOutlets)];
    for (const plan of plans) await applyPlan(db, plan, out);
  }

  // The newsroom: the league's disclosed AI journalists.
  const journalists = await db<{ id: string; slug: string; name: string }[]>`
    select e.id, e.slug, e.name from editorial_agents e
    where not exists (select 1 from person_roles r where r.editorial_agent_id = e.id) order by e.created_at`;
  for (const j of journalists) {
    const seed = `journalist:${j.id}`;
    await db.begin(async (tx) => {
      const t = tx as unknown as Db;
      const [person] = await t<{ id: string }[]>`
        insert into people (slug, name, kind, persona, seed) values (${`${j.slug}-ai`}, ${j.name}, 'ai', null, ${seed})
        on conflict (seed) do update set name = people.name returning id`;
      await t`insert into person_roles (person_id, role, editorial_agent_id) values (${person!.id}, 'journalist', ${j.id})
        on conflict do nothing`;
      out.journalists++;
    });
  }
  return out;
}

async function applyPlan(db: Db, plan: Plan, out: MediaSyncResult) {
  await db.begin(async (tx) => {
    const t = tx as unknown as Db;
    const inserted = await t<{ id: string }[]>`
      insert into outlets (slug, name, kind, team_id, league_id, profile, reach, credibility, anonymous, seed)
      values (${plan.slug}, ${plan.name}, ${plan.kind}, ${plan.team_id}, ${plan.league_id},
        ${t.json(OutletProfile.parse(plan.profile) as never)}, ${plan.reach}, ${plan.credibility}, ${plan.anonymous}, ${plan.seed})
      on conflict (seed) do nothing returning id`;
    if (!inserted.length) return; // seeded before: nothing rerolls
    out.outlets++;
    const outletId = inserted[0]!.id;
    for (const m of plan.members) {
      let personId = m.existingPersonId;
      if (!personId) {
        const name = creatorName(m.seed);
        const [p] = await t<{ id: string }[]>`
          insert into people (slug, name, kind, persona, seed)
          values (${personSlug(name, m.seed)}, ${name}, 'person', ${t.json(personaFor(m.seed) as never)}, ${m.seed})
          on conflict (seed) do update set name = people.name returning id`;
        personId = p!.id;
        out.people++;
      }
      const role = plan.kind === "supporter-group" ? "supporter" : "creator";
      await t`insert into person_roles (person_id, role, outlet_id, team_id, title)
        values (${personId}, ${role}, ${outletId}, ${plan.team_id}, ${m.title}) on conflict do nothing`;
    }
  });
}
