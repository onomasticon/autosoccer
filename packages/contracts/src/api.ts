/**
 * Public read API (v1) response contracts. Route handlers must return data that
 * parses with these schemas; the web app consumes them as types.
 */
import { z } from "zod";
import { PlayerCareersResponse } from "./careers.ts";
import { ClubStaffResponse, LeagueCastResponse, PersonProfile } from "./cast.ts";
import { ErrorEnvelope, Id, MicroUsd, Slug } from "./common.ts";
import { DealView, TakeoverView } from "./deals.ts";
import {
  AgentRun,
  Article,
  EditorialAgent,
  Fixture,
  ManagerAgent,
  Player,
  ReplayArtifact,
  Season,
  TacticalRevision,
  Team,
} from "./domain.ts";
import { DugoutResponse, ManagerProfile, TeamDugoutResponse } from "./dugout.ts";
import { ClubFinancesResponse } from "./finance.ts";
import { CharterResponse, LeagueFounding } from "./founding.ts";
import { Match, OfficialEvent, TeamMatchStats } from "./match.ts";
import { OutletResponse, OutletSummary, SupporterMoodResponse, VoicesResponse } from "./media.ts";
import { SeasonOpportunitiesResponse, TeamStrategyResponse } from "./opportunities.ts";
import { ShowListResponse, ShowResponse } from "./shows.ts";
import { PostListResponse, PostResponse, StoryListResponse, StoryResponse } from "./social.ts";
import { PlayerListResponse, PlayerProfileResponse, SpotlightResponse } from "./spotlight.ts";
import { FixtureStory } from "./story.ts";
import { TransferWindowKind, TransferWindowResponse } from "./transfers.ts";

export const FormResult = z.enum(["W", "D", "L"]);

export const StandingRow = z.object({
  /** Position within the club's division (or the whole league when the season isn't divided). */
  position: z.number().int().positive(),
  /** The club's division (1 is the top one); null or absent when the season isn't divided. */
  division: z.number().int().positive().nullable().optional(),
  team: Team,
  played: z.number().int().nonnegative(),
  won: z.number().int().nonnegative(),
  drawn: z.number().int().nonnegative(),
  lost: z.number().int().nonnegative(),
  goalsFor: z.number().int().nonnegative(),
  goalsAgainst: z.number().int().nonnegative(),
  goalDifference: z.number().int(),
  points: z.number().int().nonnegative(),
  /** Most recent last. */
  form: z.array(FormResult).max(5),
  /** Wins awarded by walkover and fixtures forfeited (insolvency/1); included in won / lost. */
  walkovers: z.number().int().nonnegative().optional(),
  forfeits: z.number().int().nonnegative().optional(),
  /**
   * Set when the club withdrew from the season (bankrupt): the first round it didn't play. A
   * withdrawn club is placed below every club still in the season and can't win a prize.
   */
  withdrawn: z.object({ round: z.number().int().positive() }).nullable().optional(),
});
export type StandingRow = z.infer<typeof StandingRow>;

/**
 * A fixture that isn't played because a club withdrew (insolvency/1): a walkover awarded to the club
 * still in (3 points, no goals), or void when both have withdrawn. Set as soon as it's known, before
 * the fixture's round resolves it (`status` is completed once it has).
 */
export const Forfeit = z.object({
  kind: z.enum(["walkover", "void"]),
  /** The club awarded the walkover (null when void). */
  awardedTo: Id.nullable(),
  /** The withdrawn club(s). */
  withdrawn: z.array(Id).min(1).max(2),
});
export type Forfeit = z.infer<typeof Forfeit>;

export const FixtureView = Fixture.extend({
  home: Team,
  away: Team,
  score: z.object({ home: z.number().int(), away: z.number().int() }).nullable(),
  forfeit: Forfeit.nullable().optional(),
  /** The division the fixture is played in, when the season is divided. */
  division: z.number().int().positive().nullable().optional(),
});
export type FixtureView = z.infer<typeof FixtureView>;

export const PublicManager = ManagerAgent.pick({
  id: true,
  slug: true,
  name: true,
  persona: true,
  philosophy: true,
  model: true,
  memory: true,
});

export const SeasonResponse = z.object({
  season: Season,
  teams: z.array(Team),
  rounds: z.number().int(),
  /** Set when the season is divided: each division's name and clubs (ids), top first. */
  divisions: z
    .array(z.object({ division: z.number().int().positive(), name: z.string(), teams: z.array(Id) }))
    .optional(),
});
/** Who can still win the league after the last completed round, and whether it's settled. */
export const TitleRace = z.object({
  roundsLeft: z.number().int().nonnegative(),
  /** Teams that can still finish first, leader first (just the champion once it's settled). */
  contenders: z.array(Team),
  /** Set once nobody can catch the leader, before or at the end of the season. */
  clinched: Team.nullable(),
});
export type TitleRace = z.infer<typeof TitleRace>;

/** A club declared bankrupt in a season (insolvency/1). */
export const Withdrawal = z.object({
  team: Team,
  /** The first round it didn't play. */
  round: z.number().int().positive(),
  reason: z.string(),
  declaredAt: z.string(),
});
export type Withdrawal = z.infer<typeof Withdrawal>;

/** One division of a divided season: its name, how many clubs go up and down, and its title race. */
export const Division = z.object({
  division: z.number().int().positive(),
  name: z.string(),
  /** Clubs promoted from the top / relegated from the bottom at the season's end (0 for the top / bottom division). */
  promoted: z.number().int().nonnegative(),
  relegated: z.number().int().nonnegative(),
  race: TitleRace,
});
export type Division = z.infer<typeof Division>;

export const StandingsResponse = z.object({
  season: Season,
  afterRound: z.number().int().nonnegative(),
  /** Every club, ordered by division then position. */
  rows: z.array(StandingRow),
  /** The title race (the top division's, when the season is divided). */
  race: TitleRace,
  withdrawals: z.array(Withdrawal).optional(),
  /** Set when the season is divided: one entry per division, top first. */
  divisions: z.array(Division).optional(),
});
/** One line of the roll of honour: a season and, once played, who won it and who scored most. */
export const SeasonSummary = z.object({
  season: Season,
  /** Rounds completed so far, and in total. */
  roundsPlayed: z.number().int().nonnegative(),
  rounds: z.number().int().nonnegative(),
  /** First in the table: the champion once the season is completed, the leader before that. */
  leader: StandingRow.nullable(),
  runnerUp: StandingRow.nullable(),
  /** Points between first and second. */
  margin: z.number().int().nonnegative().nullable(),
  /** Players level on the most goals (own goals excluded). Empty before the first goal. */
  topScorers: z.array(z.object({ playerId: Id, name: z.string(), team: Team, goals: z.number().int().positive() })),
  /** Round after which the title could no longer change hands (null while it's open). */
  decidedAfterRound: z.number().int().positive().nullable(),
  goalsPerMatch: z.number().nonnegative(),
});
export const SeasonListResponse = z.object({ items: z.array(SeasonSummary) });

/**
 * A competition that owns seasons (#93). The default league is the one the site shows; concluded
 * and archived leagues stay browsable. `division` and `tier` are labels only (no promotion yet).
 */
export const League = z.object({
  slug: Slug,
  name: z.string(),
  status: z.enum(["draft", "active", "concluded", "archived"]),
  division: z.string().nullable(),
  tier: z.number().int().positive().nullable(),
  isDefault: z.boolean(),
  description: z.string(),
  seasons: z.number().int().nonnegative(),
  /** The league's newest non-draft season, if any. */
  latestSeason: z.object({ slug: Slug, name: z.string(), status: z.string() }).nullable(),
  concludedAt: z.string().nullable(),
  archivedAt: z.string().nullable(),
});
export type League = z.infer<typeof League>;
export const LeagueListResponse = z.object({ items: z.array(League) });
export const LeagueDetailResponse = z.object({
  league: League,
  seasons: z.array(SeasonSummary),
  /** How the league began, for a league founded by models (inaugural/1); null otherwise. */
  founding: LeagueFounding.nullable().default(null),
});

/** Goals per player (own goals excluded), most first; ties share a rank. */
export const ScorerRow = z.object({
  rank: z.number().int().positive(),
  playerId: Id,
  name: z.string(),
  team: Team,
  goals: z.number().int().positive(),
  /** Matches the player started (from the official lineups). */
  matches: z.number().int().nonnegative(),
});
export const ScorersResponse = z.object({
  /** The season, or null for all seasons together. */
  season: Season.nullable(),
  items: z.array(ScorerRow),
});

const SeasonRef = Season.pick({ slug: true, name: true });
/** League records across every completed season (ties listed together). */
export const RecordsResponse = z.object({
  mostPoints: z.array(z.object({ season: SeasonRef, team: Team, points: z.number().int(), played: z.number().int() })),
  perfectSeasons: z.array(z.object({ season: SeasonRef, team: Team, won: z.number().int() })),
  mostGoalsInSeason: z.array(z.object({ season: SeasonRef, name: z.string(), team: Team, goals: z.number().int() })),
  biggestWin: z.array(
    z.object({
      season: SeasonRef,
      round: z.number().int(),
      matchId: Id,
      winner: Team,
      loser: Team,
      score: z.string(),
      margin: z.number().int(),
    }),
  ),
});

export const FixturesResponse = z.object({
  season: Season,
  rounds: z.array(z.object({ round: z.number().int().positive(), fixtures: z.array(FixtureView) })),
});
export const TeamListResponse = z.object({ items: z.array(Team) });
/** A player ruled out by injury (injury/1). */
export const Injury = z.object({
  playerId: Id,
  injuredRound: z.number().int(),
  /** The last round they miss; they're available again after it. */
  untilRound: z.number().int(),
});
export type Injury = z.infer<typeof Injury>;
/** A starter who missed a match, and who played instead (a squad player or an emergency call-up). */
export const Absence = z.object({
  teamId: Id,
  player: z.object({ id: Id, name: z.string() }),
  replacedBy: z.object({ id: Id, name: z.string() }),
  reason: z.literal("injured"),
  emergency: z.boolean(),
});
export type Absence = z.infer<typeof Absence>;

export const TeamDetailResponse = z.object({
  team: Team,
  players: z.array(Player),
  /** Squad players currently injured (current season). */
  injuries: z.array(Injury).optional(),
  /** The club's completed deals, newest first (in and out), with each manager's recorded reason. */
  deals: z.array(DealView).optional(),
  /** Why the club was taken over, if it ever was: the withdrawal, the numbers and the new owners' capital. */
  takeovers: z.array(TakeoverView).optional(),
  manager: PublicManager.nullable(),
  /** The current manager as a person (cast/1), for their profile page. */
  managerPerson: z.object({ slug: Slug }).nullable().optional(),
  /** The club's fan channel and supporter groups (media/1). */
  voices: z.array(OutletSummary).optional(),
  standing: StandingRow.nullable(),
  fixtures: z.array(FixtureView),
  currentRevision: TacticalRevision.pick({
    id: true,
    version: true,
    deployment: true,
    rationale: true,
    createdAt: true,
  }).nullable(),
  /** Final position in every completed or ended-early season, newest first. */
  history: z.array(
    z.object({
      season: Season.pick({ slug: true, name: true }),
      position: z.number().int().positive(),
      points: z.number().int().nonnegative(),
      played: z.number().int().nonnegative(),
      champion: z.boolean(),
      /** The club's division that season, when it was divided (position is within it). */
      division: z.number().int().positive().nullable().optional(),
      /** Won its division (any division, the top one included). */
      divisionWinner: z.boolean().optional(),
      /** The club's name that season, when it differs from today's (before a takeover). */
      name: z.string().optional(),
      /** Set when the club withdrew from that season (bankrupt). */
      withdrawn: z.object({ round: z.number().int().positive(), reason: z.string() }).nullable().optional(),
      /** Set when the season was ended early: the standing is after that round, with no title or prizes. */
      endedEarly: z
        .object({ afterRound: z.number().int().positive(), plannedRounds: z.number().int().positive() })
        .optional(),
    }),
  ),
  /** The league the current season belongs to, and whether this club plays in it (archived clubs don't). */
  inCurrentLeague: z.boolean().optional(),
  /** Dated identities, oldest first: the founding name, then one per takeover, rename or new crest. */
  identities: z
    .array(
      z.object({
        name: z.string(),
        shortName: z.string(),
        /** First season under this name (null: since the club was founded). */
        fromSeason: Season.pick({ slug: true, name: true }).nullable(),
        /** crest: the same name with a new crest (crest-refresh/1). */
        reason: z.enum(["founding", "takeover", "rebrand", "crest"]),
        memo: z.string(),
      }),
    )
    .optional(),
  /** Goals per squad player: this season and all seasons (own goals excluded). */
  goals: z.array(
    z.object({ playerId: Id, season: z.number().int().nonnegative(), allTime: z.number().int().nonnegative() }),
  ),
  /** When the manager last rewrote their notebook, so stale notes read as last season's. */
  memoryWrittenAfter: z.object({ season: z.string(), round: z.number().int().positive() }).nullable(),
});
export const MatchDetailResponse = z.object({
  match: Match,
  fixture: FixtureView,
  events: z.array(OfficialEvent),
  stats: z.object({ home: TeamMatchStats, away: TeamMatchStats }).nullable(),
  lineups: z.object({ home: z.array(Player), away: z.array(Player) }),
  /** Injured starters who missed the match and who played instead. */
  absences: z.array(Absence).optional(),
  replay: ReplayArtifact.nullable(),
  revisions: z.object({
    home: TacticalRevision.pick({ id: true, version: true, deployment: true, rationale: true }).nullable(),
    away: TacticalRevision.pick({ id: true, version: true, deployment: true, rationale: true }).nullable(),
  }),
});
export const ArticleCardView = Article.pick({
  id: true,
  slug: true,
  kind: true,
  headline: true,
  standfirst: true,
  matchId: true,
  teamIds: true,
  aiGenerated: true,
  topic: true,
  priority: true,
  publishedAt: true,
}).extend({
  author: EditorialAgent.pick({ slug: true, name: true, role: true, avatar: true }),
  /**
   * The round the piece belongs to: its fixture's round, else the latest round completed when it
   * was published (null before any). Lets a reader see how current an analysis is.
   */
  round: z.number().int().positive().nullable().optional(),
  /** Rounds completed in its season since it was published: 0 while it's still the latest. */
  roundsSince: z.number().int().nonnegative().optional(),
});
export const ArticleListResponse = z.object({ items: z.array(ArticleCardView), total: z.number().int() });
export const ArticleDetailResponse = z.object({
  article: Article,
  author: EditorialAgent,
  related: z.array(ArticleCardView),
});
export const JournalistListResponse = z.object({ items: z.array(EditorialAgent) });
export const JournalistDetailResponse = z.object({ journalist: EditorialAgent, articles: z.array(ArticleCardView) });
export const BudgetRow = z.object({
  teamId: Id,
  grantedMicroUsd: MicroUsd,
  spentMicroUsd: MicroUsd,
  reservedMicroUsd: MicroUsd,
  remainingMicroUsd: MicroUsd,
  runs: z.number().int().nonnegative(),
  exhausted: z.boolean(),
});
export const BudgetResponse = z.object({ seasonId: Id, rows: z.array(BudgetRow) });

export interface RouteDef {
  method: "get";
  path: string;
  operationId: string;
  summary: string;
  params?: Record<string, z.ZodType>;
  query?: Record<string, z.ZodType>;
  response: z.ZodType;
  responseName: string;
  /** Non-JSON responses (e.g. replay file download). */
  contentType?: string;
}

const SeasonSlugParam = { season: Slug };
export const ROUTES: RouteDef[] = [
  {
    method: "get",
    path: "/leagues",
    operationId: "listLeagues",
    summary: "Every league that isn't still being set up, the default first: status, seasons and newest season",
    response: LeagueListResponse,
    responseName: "LeagueListResponse",
  },
  {
    method: "get",
    path: "/teams/{team}/charter",
    operationId: "getTeamCharter",
    summary: "A model-founded club's founding charter, founder model, submissions and rendered crest and kits",
    params: { team: Slug },
    response: CharterResponse,
    responseName: "CharterResponse",
  },
  {
    method: "get",
    path: "/leagues/{league}",
    operationId: "getLeague",
    summary: "One league and its roll of honour (archived leagues included)",
    params: { league: Slug },
    response: LeagueDetailResponse,
    responseName: "LeagueDetailResponse",
  },
  {
    method: "get",
    path: "/seasons",
    operationId: "listSeasons",
    summary:
      "Every season of a league (default: the default league), newest first: champion (or leader), runner-up, margin, top scorers",
    query: { league: Slug.optional() },
    response: SeasonListResponse,
    responseName: "SeasonListResponse",
  },
  {
    method: "get",
    path: "/records",
    operationId: "getRecords",
    summary:
      "A league's records (default: the default league) across completed seasons: most points, perfect seasons, most goals, biggest win",
    query: { league: Slug.optional() },
    response: RecordsResponse,
    responseName: "RecordsResponse",
  },
  {
    method: "get",
    path: "/scorers",
    operationId: "listAllTimeScorers",
    summary:
      "All-time top scorers: across every season, or one league's seasons (league), or only goals scored in one of its divisions (division)",
    query: { league: Slug.optional(), division: z.coerce.number().int().positive().optional() },
    response: ScorersResponse,
    responseName: "ScorersResponse",
  },
  {
    method: "get",
    path: "/seasons/{season}/scorers",
    operationId: "listScorers",
    summary: "A season's top scorers (own goals excluded)",
    params: SeasonSlugParam,
    response: ScorersResponse,
    responseName: "ScorersResponse",
  },
  {
    method: "get",
    path: "/seasons/current",
    operationId: "getCurrentSeason",
    summary: "Current season with its teams",
    response: SeasonResponse,
    responseName: "SeasonResponse",
  },
  {
    method: "get",
    path: "/seasons/{season}/standings",
    operationId: "getStandings",
    summary: "League table (points, GD, GF, head-to-head tie-breaks)",
    params: SeasonSlugParam,
    response: StandingsResponse,
    responseName: "StandingsResponse",
  },
  {
    method: "get",
    path: "/seasons/{season}/fixtures",
    operationId: "getFixtures",
    summary: "Fixtures and results grouped by round",
    params: SeasonSlugParam,
    response: FixturesResponse,
    responseName: "FixturesResponse",
  },
  {
    method: "get",
    path: "/seasons/{season}/budget",
    operationId: "getBudget",
    summary: "Per-team compute budget ledger summary",
    params: SeasonSlugParam,
    response: BudgetResponse,
    responseName: "BudgetResponse",
  },
  {
    method: "get",
    path: "/teams",
    operationId: "listTeams",
    summary: "All teams",
    response: TeamListResponse,
    responseName: "TeamListResponse",
  },
  {
    method: "get",
    path: "/teams/{team}",
    operationId: "getTeam",
    summary: "Team profile: roster, manager, form, fixtures",
    params: { team: Slug },
    response: TeamDetailResponse,
    responseName: "TeamDetailResponse",
  },
  {
    method: "get",
    path: "/matches/{match}",
    operationId: "getMatch",
    summary: "Match centre: result, events, stats, lineups, replay",
    params: { match: Id },
    response: MatchDetailResponse,
    responseName: "MatchDetailResponse",
  },
  {
    method: "get",
    path: "/matches/{match}/replay",
    operationId: "getMatchReplay",
    summary: "Replay file (autosoccer-replay v1, gzip JSON)",
    params: { match: Id },
    response: z.unknown(),
    responseName: "ReplayFile",
    contentType: "application/gzip",
  },
  {
    method: "get",
    path: "/spotlight",
    operationId: "getSpotlight",
    summary: "Homepage lead: the latest completed round's standout player (spotlight/1), and each club's latest moment",
    response: SpotlightResponse,
    responseName: "SpotlightResponse",
  },
  {
    method: "get",
    path: "/players",
    operationId: "listPlayers",
    summary: "Every player with club, goals and starts (for search)",
    response: PlayerListResponse,
    responseName: "PlayerListResponse",
  },
  {
    method: "get",
    path: "/players/{player}",
    operationId: "getPlayer",
    summary: "Player profile: career, distinctions, recent moment, next fixture (player-profile/1)",
    params: { player: Id },
    response: PlayerProfileResponse,
    responseName: "PlayerProfileResponse",
  },
  {
    method: "get",
    path: "/people/{person}",
    operationId: "getPerson",
    summary:
      "A person: fictional background (players), model and own words (AI managers), roles and relationships (cast/1)",
    params: { person: Slug },
    response: PersonProfile,
    responseName: "PersonProfile",
  },
  {
    method: "get",
    path: "/voices",
    operationId: "listVoices",
    summary: "The league's independent media and supporter groups (media/1)",
    response: VoicesResponse,
    responseName: "VoicesResponse",
  },
  {
    method: "get",
    path: "/voices/{outlet}",
    operationId: "getOutlet",
    summary: "An outlet: format, stance, sources, audience and its people (media/1)",
    params: { outlet: Slug },
    response: OutletResponse,
    responseName: "OutletResponse",
  },
  {
    method: "get",
    path: "/posts",
    operationId: "listPosts",
    summary: "Posts by the league's voices, newest first; ?outlet=, ?person= or ?fixture= narrows them (social/1)",
    response: PostListResponse,
    responseName: "PostListResponse",
  },
  {
    method: "get",
    path: "/posts/{post}",
    operationId: "getPost",
    summary: "A post, its citations, its prediction and any revisits (social/1)",
    params: { post: Slug },
    response: PostResponse,
    responseName: "PostResponse",
  },
  {
    method: "get",
    path: "/teams/{team}/staff",
    operationId: "getClubStaff",
    summary:
      "The people around a club: staff, captain and their advice from the record; the AI manager decides (cast/1)",
    params: { team: Slug },
    response: ClubStaffResponse,
    responseName: "ClubStaffResponse",
  },
  {
    method: "get",
    path: "/leagues/{league}/cast",
    operationId: "getLeagueCast",
    summary: "A league's officials and agents, with what each is responsible for (cast/1)",
    params: { league: Slug },
    response: LeagueCastResponse,
    responseName: "LeagueCastResponse",
  },
  {
    method: "get",
    path: "/shows",
    operationId: "listShows",
    summary: "Round shows (show/1): the latest edition of each programme and the published archive",
    query: { league: Slug.optional(), season: Slug.optional() },
    response: ShowListResponse,
    responseName: "ShowListResponse",
  },
  {
    method: "get",
    path: "/shows/{show}",
    operationId: "getShow",
    summary: "A round show edition (show/1): its chapters and timed cues (speech, replay clips, cards)",
    params: { show: Slug },
    response: ShowResponse,
    responseName: "ShowResponse",
  },
  {
    method: "get",
    path: "/teams/{team}/supporters",
    operationId: "getSupporterMood",
    summary:
      "How a club's supporters feel this season, from its results, and what each result did (consequences/1), with its fan lore (lore/1)",
    params: { team: Slug },
    response: SupporterMoodResponse,
    responseName: "SupporterMoodResponse",
  },
  {
    method: "get",
    path: "/stories",
    operationId: "listDevelopingStories",
    summary:
      "Stories that develop over matchdays, newest activity first; ?team=, ?season= or ?player= narrows them (story/1)",
    response: StoryListResponse,
    responseName: "StoryListResponse",
  },
  {
    method: "get",
    path: "/stories/{story}",
    operationId: "getDevelopingStory",
    summary: "A developing story: the recorded events and the posts about it, in order (story/1)",
    params: { story: Slug },
    response: StoryResponse,
    responseName: "StoryResponse",
  },
  {
    method: "get",
    path: "/articles",
    operationId: "listArticles",
    summary: "Published articles: newest first, or biggest story first with sort=priority",
    query: {
      limit: z.coerce.number().int().min(1).max(50).optional(),
      team: Slug.optional(),
      match: Id.optional(),
      sort: z.enum(["recent", "priority"]).optional(),
    },
    response: ArticleListResponse,
    responseName: "ArticleListResponse",
  },
  {
    method: "get",
    path: "/articles/{article}",
    operationId: "getArticle",
    summary: "Article with author and related stories",
    params: { article: Slug },
    response: ArticleDetailResponse,
    responseName: "ArticleDetailResponse",
  },
  {
    method: "get",
    path: "/journalists",
    operationId: "listJournalists",
    summary: "Persistent AI journalists",
    response: JournalistListResponse,
    responseName: "JournalistListResponse",
  },
  {
    method: "get",
    path: "/journalists/{journalist}",
    operationId: "getJournalist",
    summary: "Journalist profile with articles",
    params: { journalist: Slug },
    response: JournalistDetailResponse,
    responseName: "JournalistDetailResponse",
  },
];

export { ErrorEnvelope };

export type ArticleCardView = z.infer<typeof ArticleCardView>;
export type SeasonResponse = z.infer<typeof SeasonResponse>;
export type StandingsResponse = z.infer<typeof StandingsResponse>;
export type FixturesResponse = z.infer<typeof FixturesResponse>;
export type SeasonSummary = z.infer<typeof SeasonSummary>;
export type SeasonListResponse = z.infer<typeof SeasonListResponse>;
export type LeagueListResponse = z.infer<typeof LeagueListResponse>;
export type LeagueDetailResponse = z.infer<typeof LeagueDetailResponse>;
export type ScorerRow = z.infer<typeof ScorerRow>;
export type ScorersResponse = z.infer<typeof ScorersResponse>;
export type RecordsResponse = z.infer<typeof RecordsResponse>;
export type TeamListResponse = z.infer<typeof TeamListResponse>;
export type TeamDetailResponse = z.infer<typeof TeamDetailResponse>;
export type MatchDetailResponse = z.infer<typeof MatchDetailResponse>;
export type ArticleListResponse = z.infer<typeof ArticleListResponse>;
export type ArticleDetailResponse = z.infer<typeof ArticleDetailResponse>;
export type JournalistListResponse = z.infer<typeof JournalistListResponse>;
export type JournalistDetailResponse = z.infer<typeof JournalistDetailResponse>;
export type BudgetResponse = z.infer<typeof BudgetResponse>;

export const RevisionHistoryResponse = z.object({ team: Team, seasonId: Id, items: z.array(TacticalRevision) });
export type RevisionHistoryResponse = z.infer<typeof RevisionHistoryResponse>;
ROUTES.push({
  method: "get",
  path: "/teams/{team}/revisions",
  operationId: "getTeamRevisions",
  summary: "Tactical revision history for the current season (valid and rejected, for audit)",
  params: { team: Slug },
  response: RevisionHistoryResponse,
  responseName: "RevisionHistoryResponse",
});

export const AgentRunListResponse = z.object({ team: Team, items: z.array(AgentRun) });
export type AgentRunListResponse = z.infer<typeof AgentRunListResponse>;
ROUTES.push({
  method: "get",
  path: "/teams/{team}/agent-runs",
  operationId: "getTeamAgentRuns",
  summary: "Manager agent runs for the current season: prompts, outputs, model, tokens and cost (audit trail)",
  params: { team: Slug },
  response: AgentRunListResponse,
  responseName: "AgentRunListResponse",
});

ROUTES.push(
  {
    method: "get",
    path: "/seasons/{season}/dugout",
    operationId: "getDugout",
    summary:
      "Inside the Dugout: each AI manager's decision → match → reflection chain, and two managers' readings of the same result",
    params: SeasonSlugParam,
    response: DugoutResponse,
    responseName: "DugoutResponse",
  },
  {
    method: "get",
    path: "/teams/{team}/dugout",
    operationId: "getTeamDugout",
    summary: "One club's manager story for the current season (decisions, results, lessons, next fixture)",
    params: { team: Slug },
    response: TeamDugoutResponse,
    responseName: "TeamDugoutResponse",
  },
  {
    method: "get",
    path: "/teams/{team}/strategy",
    operationId: "getTeamStrategy",
    summary:
      "A club manager's season plan (AI-written, not part of the record) and its opportunity record (opportunities/1)",
    params: { team: Slug },
    response: TeamStrategyResponse,
    responseName: "TeamStrategyResponse",
  },
  {
    method: "get",
    path: "/seasons/{season}/opportunities",
    operationId: "getSeasonOpportunities",
    summary:
      "Season strategies and daily management for every club: outcomes and costs per club and per model (opportunities/1)",
    params: { season: Slug },
    response: SeasonOpportunitiesResponse,
    responseName: "SeasonOpportunitiesResponse",
  },
);

ROUTES.push({
  method: "get",
  path: "/fixtures/{id}/story",
  operationId: "getFixtureStory",
  summary:
    "Fixture story (fixture-story/1): why it matters before kickoff (facts known then) and what changed afterwards, with cited fact ids",
  params: { id: Id },
  response: FixtureStory,
  responseName: "FixtureStory",
});

ROUTES.push({
  method: "get",
  path: "/teams/{team}/manager-profile",
  operationId: "getManagerProfile",
  summary:
    "Manager profile (manager-profile/1): patterns in the AI manager's recorded decisions across seasons (or ?season=), each with the matches that support it, plus notable decisions and the latest lesson",
  params: { team: Slug },
  query: { season: Slug.optional() },
  response: ManagerProfile,
  responseName: "ManagerProfile",
});

ROUTES.push({
  method: "get",
  path: "/teams/{team}/careers",
  operationId: "getTeamCareers",
  summary:
    "Player careers (player-careers/1): ratings season by season (snapshot or baseline, with the development rule's changes), starts and goals from the record, and recent form",
  params: { team: Slug },
  response: PlayerCareersResponse,
  responseName: "PlayerCareersResponse",
});

ROUTES.push({
  method: "get",
  path: "/teams/{team}/finances",
  operationId: "getClubFinances",
  summary:
    "Club finances (club-finances/1): the club's fictional treasury: balance, wages still due, headroom, income and spending by season and source, recent entries, and the rule's numbers",
  params: { team: Slug },
  response: ClubFinancesResponse,
  responseName: "ClubFinancesResponse",
});

ROUTES.push({
  method: "get",
  path: "/transfers",
  operationId: "getTransferWindow",
  summary:
    "Transfer window (transfer-window/1): the latest window (or the season's with ?season=, and ?kind=preseason|midseason for one of a transfer/2 season's two fee windows): phase and deadline, listings, every bid with fee, wage, status and both managers' reasons, and the rules",
  query: { season: Slug.optional(), kind: TransferWindowKind.optional() },
  response: TransferWindowResponse,
  responseName: "TransferWindowResponse",
});
