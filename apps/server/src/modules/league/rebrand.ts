/**
 * Renaming a club (rebrand/1), the operator's choice: e.g. the Founders League's clubs taking the names
 * their owner picked, which nod to each club's model. The club keeps its id and slug (links and
 * supporter follows), squad, finances, records and honours; the new identity applies from the
 * league's current season, and the old name stays on the seasons it was used in (team_identities),
 * as a takeover's rebrand does. The founding charter is history and keeps the name the club was
 * founded under.
 *
 * A new slug and city can come with the name. The old slug becomes an alias (team_slug_aliases), so
 * links and follows redirect to the new one. Re-running for the same season amends that season's
 * rebrand rather than adding another.
 *
 * Only before the club has played in that season: a club isn't renamed part-way through one.
 */
import type { Db } from "@autosoccer/db";
import { normaliseName, textProblems } from "../founding/validate.ts";

export const REBRAND_RULE = "rebrand/1";

export interface RebrandInput {
  league: string;
  /** The club's slug, or the model that manages it. */
  team: string;
  name: string;
  shortName: string;
  /** A new home town (default: unchanged). */
  city?: string;
  /** A new URL slug (default: unchanged); the old one redirects. */
  slug?: string;
  /** The crest monogram (default: the name's initials, see glyphFor). */
  glyph?: string;
  /** Shown on the club's page under its former names. */
  memo: string;
  dryRun?: boolean;
}

export interface RebrandResult {
  team: { id: string; slug: string };
  from: { name: string; shortName: string; city: string; slug: string };
  to: { name: string; shortName: string; glyph: string; city: string; slug: string };
  /** True when it amended this season's earlier rebrand. */
  amended: boolean;
  season: string;
  applied: boolean;
}

class DryRun extends Error {
  constructor(readonly result: RebrandResult) {
    super("dry run");
  }
}

/** The crest monogram for a name: its initials, leaving out "FC"/"AFC" (one or two letters). */
export function glyphFor(name: string): string {
  const words = name
    .split(/\s+/)
    .filter((w) => !/^a?fc$/i.test(w))
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean);
  const letters = words.map((w) => w[0]!.toUpperCase());
  return (letters.length > 1 ? letters.slice(0, 2).join("") : letters[0]) ?? "?";
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function rebrandProblems(
  name: string,
  shortName: string,
  city?: string,
  slug?: string,
  glyph?: string,
): string[] {
  const out = textProblems("name", name);
  if (city !== undefined) {
    out.push(...textProblems("city", city));
    if (!city.trim() || city.length > 60) out.push("city must be 1 to 60 characters");
  }
  if (slug !== undefined && (!SLUG.test(slug) || slug.length > 60))
    out.push("slug must be lowercase letters, digits and single hyphens");
  if (glyph !== undefined && !/^[A-Z0-9]{1,3}$/.test(glyph))
    out.push("crest glyph must be 1 to 3 capital letters or digits");
  if (!name.trim() || name.length > 60) out.push("name must be 1 to 60 characters");
  if (!normaliseName(name)) out.push("name has no letters");
  if (!/^[A-Z0-9]{3}$/.test(shortName)) out.push("short name must be exactly 3 capital letters or digits");
  return out;
}

export async function rebrand(db: Db, input: RebrandInput): Promise<RebrandResult> {
  const name = input.name.trim();
  const shortName = input.shortName.trim();
  const memo = input.memo.trim();
  const city = input.city?.trim();
  const newSlug = input.slug?.trim();
  const glyphIn = input.glyph?.trim();
  const problems = rebrandProblems(name, shortName, city, newSlug, glyphIn);
  if (problems.length) throw new Error(problems.join("; "));
  if (!memo) throw new Error("give a reason for the rename (--memo)");
  try {
    return await db.begin(async (tx) => {
      const t = tx as unknown as Db;
      const [l] = await t<{ id: string }[]>`select id from leagues where slug = ${input.league}`;
      if (!l) throw new Error(`no league ${input.league}`);
      const [team] = await t<{ id: string; slug: string; name: string; short_name: string; crest: object }[]>`
        select t.id, t.slug, t.name, t.short_name, t.crest from teams t
        left join manager_agents m on m.team_id = t.id
        where (t.slug = ${input.team} or m.model = ${input.team}
            or t.id = (select team_id from team_slug_aliases where slug = ${input.team}))
          and t.id in (select team_id from season_teams st join seasons s on s.id = st.season_id where s.league_id = ${l.id})
        for update of t`;
      if (!team) throw new Error(`no club ${input.team} in ${input.league}`);
      const [season] = await t<{ id: string; slug: string; name: string }[]>`
        select s.id, s.slug, s.name from seasons s join season_teams st on st.season_id = s.id and st.team_id = ${team.id}
        where s.league_id = ${l.id} and s.status in ('draft', 'scheduled', 'active') order by s.created_at desc limit 1`;
      if (!season) throw new Error(`${team.name} has no season to come: a club takes a new name from a season on`);
      const [played] = await t<{ n: number }[]>`
        select count(*)::int as n from fixtures where season_id = ${season.id} and status = 'completed'
          and ${team.id} in (home_team_id, away_team_id)`;
      if (played!.n > 0)
        throw new Error(`${team.name} has already played in ${season.name}: a club isn't renamed part-way through one`);
      const [already] = await t<{ id: string; reason: string }[]>`
        select id, reason from team_identities where team_id = ${team.id} and from_season_id = ${season.id}`;
      if (already && already.reason !== "rebrand")
        throw new Error(`${team.name} already has a new identity from ${season.name} (${already.reason})`);
      // Other clubs' names and short names, now or before (the club may keep or reuse its own).
      const used = await t<{ name: string; short_name: string }[]>`
        select name, short_name from team_identities where team_id <> ${team.id}
        union select name, short_name from teams where id <> ${team.id}`;
      if (used.some((u) => normaliseName(u.name) === normaliseName(name)))
        throw new Error(`the name "${name}" is already used by a club, now or before`);
      if (used.some((u) => u.short_name === shortName))
        throw new Error(`the short name ${shortName} is already used by another club`);
      if (newSlug && newSlug !== team.slug) {
        const [clash] = await t`
          select 1 from teams where slug = ${newSlug} and id <> ${team.id}
          union all select 1 from team_slug_aliases where slug = ${newSlug} and team_id <> ${team.id}`;
        if (clash) throw new Error(`the slug ${newSlug} is used by another club, now or before`);
      }

      const glyph = glyphIn ?? glyphFor(name);
      const crest = { ...team.crest, glyph };
      const [cur] = await t<{ city: string; primary_color: string; secondary_color: string }[]>`
        select city, primary_color, secondary_color from teams where id = ${team.id}`;
      const toCity = city ?? cur!.city;
      const toSlug = newSlug ?? team.slug;
      if (already)
        await t`update team_identities set name = ${name}, short_name = ${shortName}, city = ${toCity},
          crest = ${t.json(crest as never)}, memo = ${memo} where id = ${already.id}`;
      else
        await t`insert into team_identities (team_id, from_season_id, name, short_name, city, primary_color,
            secondary_color, crest, reason, memo)
          values (${team.id}, ${season.id}, ${name}, ${shortName}, ${toCity}, ${cur!.primary_color},
            ${cur!.secondary_color}, ${t.json(crest as never)}, 'rebrand', ${memo})`;
      if (toSlug !== team.slug) {
        await t`delete from team_slug_aliases where slug = ${toSlug}`; // the club taking back an old slug
        await t`insert into team_slug_aliases (slug, team_id) values (${team.slug}, ${team.id})`;
      }
      await t`update teams set name = ${name}, short_name = ${shortName}, city = ${toCity}, slug = ${toSlug},
        crest = ${t.json(crest as never)} where id = ${team.id}`;
      const result: RebrandResult = {
        team: { id: team.id, slug: toSlug },
        from: { name: team.name, shortName: team.short_name, city: cur!.city, slug: team.slug },
        to: { name, shortName, glyph, city: toCity, slug: toSlug },
        season: season.slug,
        amended: !!already,
        applied: !input.dryRun,
      };
      if (input.dryRun) throw new DryRun(result);
      return result;
    });
  } catch (e) {
    if (e instanceof DryRun) return { ...e.result, applied: false };
    throw e;
  }
}
