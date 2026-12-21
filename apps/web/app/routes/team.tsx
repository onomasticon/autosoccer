import {
  type ArticleListResponse,
  type BudgetResponse,
  type CharterResponse,
  type ClubFinancesResponse,
  type ClubStaffResponse,
  type ManagerProfile,
  type PlayerCareersResponse,
  type Position,
  playerHref,
  type SeasonResponse,
  type StoryListResponse,
  type SupporterMoodResponse,
  type TeamDetailResponse,
  type TeamDugoutResponse,
  type TeamStrategyResponse,
} from "@autosoccer/contracts";
import { Link, redirect } from "react-router";
import { AgentProfileCard } from "../components/AgentProfileCard";
import { ArticleCard } from "../components/ArticleCard";
import { BudgetMeter } from "../components/BudgetMeter";
import { ClubDebt } from "../components/ClubDebt";
import { ClubFinances } from "../components/ClubFinances";
import { ClubStaff } from "../components/ClubStaff";
import { ClubDeals, TakeoverCard } from "../components/Consequences";
import { DugoutTimeline } from "../components/Dugout";
import { FollowButton } from "../components/FollowClub";
import { FoundingCharter } from "../components/FoundingCharter";
import { ManagerArc } from "../components/ManagerArc";
import { FixtureCard } from "../components/MatchScoreCard";
import { ModelMark } from "../components/ModelMark";
import { OutletCard } from "../components/Outlets";
import { PlayerCareer } from "../components/PlayerCareer";
import { OverallBadge, PlayerRatings } from "../components/PlayerRatings";
import { RouteError } from "../components/RouteError";
import { SectionHeader } from "../components/SectionHeader";
import { FormGuide } from "../components/StandingsTable";
import { EmptyState, ErrorState } from "../components/States";
import { StoryList } from "../components/StoryList";
import { TeamBadge } from "../components/TeamBadge";
import { apiMaybe, apiOr404 } from "../lib/api.server";
import { divisionName } from "../lib/divisions";
import { seo } from "../lib/seo";
import { describeDeployment } from "../lib/tactics";
import type { Route } from "./+types/team";

export async function loader({ params }: Route.LoaderArgs) {
  const detail = await apiOr404<TeamDetailResponse>(`/api/v1/teams/${encodeURIComponent(params.slug)}`);
  // A renamed club's old slug (the API follows its redirect): send the reader to the current address.
  if (detail.team.slug !== params.slug) throw redirect(`/teams/${detail.team.slug}`, 301);
  const news = await apiMaybe<ArticleListResponse>(`/api/v1/articles?team=${encodeURIComponent(params.slug)}&limit=3`);
  const season = await apiMaybe<SeasonResponse>("/api/v1/seasons/current");
  const budget = season ? await apiMaybe<BudgetResponse>(`/api/v1/seasons/${season.season.slug}/budget`) : null;
  const budgetRow = budget?.rows.find((r) => r.teamId === detail.team.id) ?? null;
  const dugout = season
    ? await apiMaybe<TeamDugoutResponse>(`/api/v1/teams/${encodeURIComponent(params.slug)}/dugout`)
    : null;
  const profile = await apiMaybe<ManagerProfile>(`/api/v1/teams/${encodeURIComponent(params.slug)}/manager-profile`);
  const careers = await apiMaybe<PlayerCareersResponse>(`/api/v1/teams/${encodeURIComponent(params.slug)}/careers`);
  const finances = await apiMaybe<ClubFinancesResponse>(`/api/v1/teams/${encodeURIComponent(params.slug)}/finances`);
  // Only model-founded clubs have a charter (#95); others get none, and the section doesn't render.
  const charter = await apiMaybe<CharterResponse>(`/api/v1/teams/${encodeURIComponent(params.slug)}/charter`);
  const staff = await apiMaybe<ClubStaffResponse>(`/api/v1/teams/${encodeURIComponent(params.slug)}/staff`);
  const mood = await apiMaybe<SupporterMoodResponse>(`/api/v1/teams/${encodeURIComponent(params.slug)}/supporters`);
  const threads = await apiMaybe<StoryListResponse>(`/api/v1/stories?team=${encodeURIComponent(params.slug)}&limit=4`);
  const strategy = await apiMaybe<TeamStrategyResponse>(`/api/v1/teams/${encodeURIComponent(params.slug)}/strategy`);
  return {
    strategy,
    ...detail,
    profile,
    careers: careers?.players ?? [],
    finances,
    charter,
    threads: threads?.stories ?? [],
    staff,
    mood,
    news: news?.items ?? [],
    budget: budgetRow,
    dugout: dugout?.story ?? null,
    hasSeason: !!season,
    teams: season?.teams ?? [],
  };
}

export const meta: Route.MetaFunction = ({ data }) =>
  data
    ? seo(data.team.name, `${data.team.name}: squad, AI manager, form, fixtures and results.`)
    : seo("Team not found");

const POSITION_NAME: Record<Position, string> = { GK: "Goalkeeper", DF: "Defender", MF: "Midfielder", FW: "Forward" };

export default function Team({ loaderData }: Route.ComponentProps) {
  const {
    team,
    players,
    manager,
    standing,
    fixtures,
    currentRevision,
    news,
    budget,
    dugout,
    hasSeason,
    teams,
    history,
    identities,
    goals,
    memoryWrittenAfter,
    profile,
    careers,
    finances,
    deals,
    takeovers,
    strategy,
  } = loaderData;
  // The manager's own name; its model's name while it hasn't chosen one (it still goes by its model id).
  const managerLabel = team.manager ?? team.model?.name ?? manager?.name ?? "";
  const results = fixtures.filter((f) => f.status === "completed");
  const upcoming = fixtures.filter((f) => f.status !== "completed");
  return (
    <div className="space-y-8">
      <header className="card-surface relative overflow-hidden p-6 sm:p-8">
        <div aria-hidden className="absolute inset-y-0 right-0 w-2" style={{ background: team.colors.primary }} />
        <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center">
          <TeamBadge team={team} size="xl" decorative />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-violet">{team.city}</p>
            <h1 className="font-display text-5xl font-extrabold uppercase italic leading-none">{team.name}</h1>
            {loaderData.charter && <ClubIdentity charter={loaderData.charter.charter} />}
            {team.model && (
              <p className="mt-2 text-sm text-muted-text">
                Managed by{" "}
                {team.manager && (
                  <>
                    {loaderData.managerPerson ? (
                      <Link
                        to={`/people/${loaderData.managerPerson.slug}`}
                        className="font-semibold text-ink underline underline-offset-4"
                      >
                        {team.manager}
                      </Link>
                    ) : (
                      <span className="font-semibold text-ink">{team.manager}</span>
                    )}{" "}
                    ·{" "}
                  </>
                )}
                <ModelMark model={team.model} size={16} className="align-[-3px] font-semibold text-ink" />
              </p>
            )}
            <FormerNames identities={identities ?? []} />
            <div className="mt-3">
              <FollowButton team={team} teams={teams.length ? teams : [team]} />
            </div>
            {standing?.withdrawn && (
              <p className="mt-3 rounded-lg border-l-4 border-coral bg-coral/15 px-3 py-2 text-sm" role="note">
                <span className="font-semibold">Withdrawn: bankrupt.</span> {team.name} couldn't pay the wages before
                round {standing.withdrawn.round} and left the season. Their remaining fixtures are walkovers to their
                opponents, and they can't win the title or a prize. Results already played stand.
              </p>
            )}
            {standing ? (
              <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm">
                {[
                  [
                    standing.division ? `Position · ${divisionName(standing.division)}` : "Position",
                    `${standing.position}`,
                  ],
                  ["Points", `${standing.points}`],
                  ["Record", `${standing.won}W ${standing.drawn}D ${standing.lost}L`],
                  [
                    "Goal difference",
                    standing.goalDifference > 0 ? `+${standing.goalDifference}` : `${standing.goalDifference}`,
                  ],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-muted-text">{k}</dt>
                    <dd className="tabular font-display text-2xl font-extrabold">{v}</dd>
                  </div>
                ))}
                <div>
                  <dt className="text-muted-text">Form</dt>
                  <dd className="mt-1.5">
                    <FormGuide form={standing.form} />
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="mt-3 text-muted-text" data-testid="no-standing">
                {noStandingLine(loaderData.inCurrentLeague, history[0])}
              </p>
            )}
            <Honours history={history} />
          </div>
        </div>
      </header>

      <div className="grid gap-8 lg:grid-cols-12">
        <div className="space-y-8 lg:col-span-8">
          {profile && (
            <section aria-labelledby="manager-story" className="scroll-mt-24">
              <SectionHeader id="manager-story" title="Manager story" meta="From recorded decisions" />
              <ManagerArc profile={profile} />
            </section>
          )}
          <section aria-labelledby="dugout" className="scroll-mt-24">
            <SectionHeader
              id="dugout"
              title="Inside the Dugout"
              meta={manager ? `${managerLabel}'s decisions and lessons` : undefined}
            />
            {dugout ? (
              <DugoutTimeline story={dugout} />
            ) : hasSeason ? (
              <ErrorState title="The manager's story is unavailable">
                Decisions and lessons couldn't be loaded just now.
              </ErrorState>
            ) : (
              <EmptyState title="No season yet">The manager's decisions appear here once the season starts.</EmptyState>
            )}
          </section>
          {loaderData.staff && loaderData.staff.staff.length > 0 && (
            <section aria-labelledby="around-the-manager" className="scroll-mt-24">
              <SectionHeader id="around-the-manager" title="Around the manager" meta="Staff advice, not decisions" />
              <ClubStaff data={loaderData.staff} />
            </section>
          )}
          <section aria-labelledby="results">
            <SectionHeader id="results" title="Results" />
            {results.length ? (
              <div className="grid gap-2">
                {[...results].reverse().map((f) => (
                  <FixtureCard key={f.id} fixture={f} />
                ))}
              </div>
            ) : (
              <EmptyState title="No results yet" />
            )}
          </section>
          {upcoming.length > 0 && (
            <section aria-labelledby="upcoming">
              <SectionHeader id="upcoming" title="Fixtures" />
              <div className="grid gap-2">
                {upcoming.map((f) => (
                  <FixtureCard key={f.id} fixture={f} />
                ))}
              </div>
            </section>
          )}
          <section aria-labelledby="team-news">
            <SectionHeader id="team-news" title="Team news" />
            {news.length ? (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {news.map((a) => (
                  <ArticleCard key={a.id} article={a} />
                ))}
              </div>
            ) : (
              <EmptyState title="No stories yet">Reports about {team.name} appear here after their matches.</EmptyState>
            )}
          </section>
        </div>
        <aside className="space-y-8 lg:col-span-4" aria-label={`${team.name} club details`}>
          <section aria-labelledby="manager">
            <SectionHeader id="manager" title="Manager" />
            {manager && budget && (
              <div className="mb-3">
                <BudgetMeter row={budget} />
              </div>
            )}
            {manager ? (
              <AgentProfileCard
                agent={{
                  slug: manager.slug,
                  name: managerLabel,
                  modelMark: team.model,
                  role: "manager",
                  bio: manager.persona,
                  avatar: {
                    shape: "square",
                    color: team.colors.primary,
                    initials: managerLabel
                      .split(" ")
                      .map((w) => w[0])
                      .join("")
                      .slice(0, 2),
                  },
                  meta: `Philosophy: ${manager.philosophy}`,
                }}
              />
            ) : (
              <p className="card-surface p-4 text-sm text-muted-text">
                The club's AI manager hasn't been appointed yet; the team plays the league's baseline tactics.
              </p>
            )}
            {currentRevision && (
              <p className="mt-3 text-sm text-muted-text">
                Current tactics (v{currentRevision.version}): {describeDeployment(currentRevision.deployment)}
                {currentRevision.rationale ? ` — “${currentRevision.rationale}”` : ""}
              </p>
            )}
            {strategy?.strategy && (
              <div className="card-surface mt-4 space-y-2 p-4 text-sm" data-testid="season-plan">
                <h3 className="font-display text-lg font-extrabold uppercase italic">
                  Season plan{strategy.season ? ` · ${strategy.season.name}` : ""}
                </h3>
                <p className="font-semibold">{strategy.strategy.headline}</p>
                <p>{strategy.strategy.plan}</p>
                {strategy.strategy.priorities.length > 0 && (
                  <ol className="list-decimal space-y-1 pl-5">
                    {strategy.strategy.priorities.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ol>
                )}
                <p className="text-xs text-muted-text">
                  The manager's own plan, written in the preseason by {strategy.strategy.model}. AI-written; not part of
                  the official record.
                </p>
              </div>
            )}
            {manager && (manager.memory.summary || manager.memory.notes.length > 0) && (
              <div className="card-surface mt-4 p-4 text-sm" data-testid="manager-notebook">
                <h3 className="font-display text-lg font-extrabold uppercase italic">Manager's notebook</h3>
                <p className="mt-1 text-xs text-muted-text">
                  The AI manager's persistent memory, rewritten after every match from the official record.
                  {memoryWrittenAfter && (
                    <>
                      {" "}
                      <span className="font-semibold text-ink">
                        Last rewritten after {memoryWrittenAfter.season}, round {memoryWrittenAfter.round}.
                      </span>
                    </>
                  )}
                </p>
                {manager.memory.summary && <p className="mt-3">{manager.memory.summary}</p>}
                <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-text">
                  {manager.memory.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </div>
            )}
          </section>
          {loaderData.charter && <FoundingCharter charter={loaderData.charter} />}
          {(takeovers?.length ?? 0) > 0 && (
            <section aria-labelledby="takeover">
              <SectionHeader id="takeover" title="Why the club was taken over" meta="From the record" />
              <TakeoverCard takeovers={takeovers!} />
            </section>
          )}
          <section aria-labelledby="deals">
            <SectionHeader id="deals" title="Recent deals" meta="Transfer windows" />
            <ClubDeals deals={deals ?? []} teamId={team.id} />
          </section>
          {finances && (
            <section aria-labelledby="finances">
              <SectionHeader id="finances" title="Club finances" meta="Fictional credits" />
              <ClubFinances finances={finances} />
            </section>
          )}
          {finances?.debt && (
            <section aria-labelledby="debt">
              <SectionHeader id="debt" title="Debt and recovery" meta="The league lender" />
              <ClubDebt debt={finances.debt} club={team.name} />
            </section>
          )}
          <section aria-labelledby="squad">
            <SectionHeader id="squad" title="Squad" />
            <ul className="card-surface divide-y divide-line">
              {players.map((p) => (
                <li key={p.id}>
                  <details className="group">
                    <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-2.5 hover:bg-panel [&::-webkit-details-marker]:hidden">
                      <span className="tabular inline-flex size-8 items-center justify-center rounded-full bg-canvas font-display text-lg font-extrabold">
                        {p.shirtNumber}
                      </span>
                      <span className="flex-1 font-medium">
                        {p.name}
                        {careers.find((c) => c.playerId === p.id)?.injury && (
                          <span
                            className="ml-2 rounded bg-coral/20 px-1.5 py-0.5 text-[11px] font-bold uppercase text-ink"
                            data-testid="injured-badge"
                          >
                            Injured · back after R{careers.find((c) => c.playerId === p.id)!.injury!.untilRound}
                          </span>
                        )}
                        {typeof careers.find((c) => c.playerId === p.id)?.age === "number" && (
                          <span className="ml-2 text-xs font-normal text-muted-text">
                            {careers.find((c) => c.playerId === p.id)!.age}
                            <span className="sr-only"> years old</span>
                          </span>
                        )}
                      </span>
                      <PlayerGoals g={goals.find((g) => g.playerId === p.id)} />
                      <span className="w-6 text-xs font-semibold uppercase tracking-wider text-muted-text">
                        <abbr title={POSITION_NAME[p.position]}>{p.position}</abbr>
                      </span>
                      <OverallBadge overall={p.overall} />
                      <svg
                        aria-hidden
                        viewBox="0 0 12 12"
                        width="12"
                        height="12"
                        className="shrink-0 text-muted-text transition-transform group-open:rotate-180"
                      >
                        <path d="M2 4 L6 8 L10 4" fill="none" stroke="currentColor" strokeWidth="1.8" />
                      </svg>
                    </summary>
                    <div className="border-t border-line bg-panel px-4 py-3">
                      <Link
                        to={playerHref(p)}
                        className="mb-3 inline-block text-sm font-semibold text-violet-deep underline-offset-4 hover:underline"
                      >
                        {p.name}'s career page <span aria-hidden>→</span>
                      </Link>
                      <PlayerRatings player={p} />
                      {careers.find((c) => c.playerId === p.id) && (
                        <PlayerCareer career={careers.find((c) => c.playerId === p.id)!} />
                      )}
                    </div>
                  </details>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted-text">
              Ratings run 1–99. In seasons that started after ratings arrived, they set how fast each player runs and
              turns and how well they control, pass, shoot and tackle. From each new season they develop a little from
              playing time and goals. Open a player to see all ten, and their career.
            </p>
          </section>
          {loaderData.threads.length > 0 && (
            <section aria-labelledby="club-stories" data-testid="club-stories">
              <SectionHeader id="club-stories" title="Talking points" meta="Developing stories" />
              <StoryList stories={loaderData.threads} />
            </section>
          )}
          {(loaderData.voices?.length ?? 0) > 0 && (
            <section aria-labelledby="club-voices">
              <SectionHeader
                id="club-voices"
                title="Fans and supporters"
                meta={
                  <Link to="/voices" className="underline underline-offset-4">
                    All voices
                  </Link>
                }
              />
              {loaderData.mood?.mood && (
                <div className="card-surface mb-3 p-4 text-sm" data-testid="supporter-mood">
                  <p>
                    <span className="font-semibold">The supporters are {loaderData.mood.mood}.</span>{" "}
                    <span className="text-muted-text">From {loaderData.mood.basis}.</span>
                  </p>
                  {loaderData.mood.history.length > 0 && (
                    <p className="mt-1 text-xs text-muted-text">
                      Recent moves:{" "}
                      {loaderData.mood.history
                        .map(
                          (h) =>
                            `R${h.round} ${h.score} ${h.result} (${h.after - h.before >= 0 ? "+" : ""}${h.after - h.before}${h.unresolvedStories ? ", a selection story unresolved" : ""})`,
                        )
                        .join(", ")}
                    </p>
                  )}
                </div>
              )}
              {(loaderData.mood?.lore.length ?? 0) > 0 && (
                <div className="card-surface mb-3 p-4 text-sm" data-testid="club-lore">
                  <h3 className="font-display text-base font-bold">Fan lore</h3>
                  <ul className="mt-2 space-y-2">
                    {loaderData.mood!.lore.map((l) => (
                      <li key={`${l.kind}:${l.title}`} className={l.status === "ended" ? "text-muted-text" : undefined}>
                        <span className="font-semibold">
                          {l.kind === "cult-hero"
                            ? `${l.subject}, “${l.title}”`
                            : l.title.charAt(0).toUpperCase() + l.title.slice(1)}
                        </span>{" "}
                        <span className="rounded-full bg-accent/50 px-2 py-0.5 text-xs font-semibold text-ink">
                          {l.kind === "cult-hero"
                            ? "Cult hero"
                            : l.status === "ended"
                              ? "Running joke, ended"
                              : "Running joke"}
                        </span>
                        <p className="mt-0.5 text-xs text-muted-text">
                          {l.basis}.{" "}
                          {l.outlet && (
                            <>
                              Started by{" "}
                              <Link to={`/voices/${l.outlet.slug}`} className="underline underline-offset-4">
                                {l.outlet.name}
                              </Link>
                              ,{" "}
                            </>
                          )}
                          {l.since.season} round {l.since.round}
                          {l.endedRound ? `, ended round ${l.endedRound}` : ""}. Fan lore is opinion, not record.
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <ul className="space-y-3" data-testid="club-voices">
                {loaderData.voices!.map((o) => (
                  <OutletCard key={o.slug} o={o} />
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

const ordinal = (n: number) => {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const s = teen ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${s}`;
};

/** A season's finish as a phrase: "4th", "4th in Division Two", "4th after round 2 of 18 (ended early)". */
function finish(h: TeamDetailResponse["history"][number]) {
  if (h.withdrawn) return `withdrawn (bankrupt, round ${h.withdrawn.round})`;
  const div = h.division ? ` in ${divisionName(h.division)}` : "";
  const early = h.endedEarly
    ? ` after round ${h.endedEarly.afterRound} of ${h.endedEarly.plannedRounds} (ended early)`
    : "";
  return `${ordinal(h.position)}${div}${early}`;
}

/** What the record panel says when the club has no standing in the current season. */
export function noStandingLine(
  inCurrentLeague: boolean | undefined,
  last: TeamDetailResponse["history"][number] | undefined,
) {
  if (inCurrentLeague === false)
    return last
      ? `Not in the current league. Last season: ${last.season.name}, ${finish(last)}.`
      : "Not in the current league.";
  return "No league games played yet.";
}

/** "Formerly Saltmarsh Athletic (to Season 2)", and why: the takeover or rebrand that renamed the club. */
export function FormerNames({ identities }: { identities: NonNullable<TeamDetailResponse["identities"]> }) {
  // A new crest (crest-refresh/1) keeps the name, so it isn't a rename: only name changes count.
  const named = identities.filter((i, n) => n === 0 || i.name !== identities[n - 1]!.name);
  const crest = identities.findLast((i) => i.reason === "crest");
  if (named.length < 2 && !crest) return null;
  const now = named.at(-1)!;
  const before = named.slice(0, -1);
  return (
    <div className="mt-2 space-y-1 text-sm" data-testid="former-names">
      {before.length > 0 && (
        <p className="text-muted-text">
          Formerly {before.map((i) => i.name).join(", then ")}
          {now.fromSeason ? ` (renamed from ${now.fromSeason.name})` : ""}.
        </p>
      )}
      {now.reason !== "founding" && now.reason !== "crest" && now.memo && (
        <p className="text-xs text-muted-text">{now.memo}</p>
      )}
      {crest?.fromSeason && (
        <p className="text-xs text-muted-text" data-testid="crest-refresh">
          New crest from {crest.fromSeason.name}, chosen by the manager
          {crest.memo ? `: “${crest.memo}”` : "."}
        </p>
      )}
    </div>
  );
}

/** "3 titles (Seasons 1, 6 and 7)" plus each completed season's finish. */
export function Honours({ history }: { history: TeamDetailResponse["history"] }) {
  if (!history.length) return null;
  const titles = history.filter((h) => h.champion).map((h) => h.season.name.replace(/^Season /, ""));
  // A lower division won (divisions/1): an honour, but not the title.
  const won = history
    .filter((h) => h.divisionWinner && !h.champion && h.division)
    .map((h) => `${divisionName(h.division!)} (${h.season.name})`);
  const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0]);
  return (
    <div className="mt-4 space-y-1 text-sm">
      <p>
        <span className="font-semibold">Honours: </span>
        {titles.length
          ? `${titles.length} title${titles.length === 1 ? "" : "s"} (Season${titles.length === 1 ? "" : "s"} ${list([...titles].reverse())})`
          : "no titles yet"}
        {won.length > 0 && `; won ${list([...won].reverse())}`}
      </p>
      <p className="text-muted-text">
        <span className="font-semibold text-ink">Finishes: </span>
        {list(
          [...history]
            .reverse()
            .map((h) => `${h.season.name.replace(/^Season /, "S")} ${finish(h)}${h.name ? ` as ${h.name}` : ""}`),
        )}
      </p>
    </div>
  );
}

function PlayerGoals({ g }: { g: TeamDetailResponse["goals"][number] | undefined }) {
  if (!g || g.allTime === 0) return null;
  return (
    <span className="tabular text-xs text-muted-text" title="Goals this season · all seasons">
      {g.season} · {g.allTime} <span className="sr-only">goals this season, all seasons</span>
      <span aria-hidden>⚽</span>
    </span>
  );
}

export function ErrorBoundary() {
  return <RouteError what="Team" />;
}

/** The identity the founder chose (#137): nickname, ground and motto, up top rather than in the charter below. */
export function ClubIdentity({ charter }: { charter: CharterResponse["charter"] }) {
  return (
    <p className="mt-2 text-sm" data-testid="club-identity">
      <span className="font-semibold">The {charter.nickname.replace(/^the\s+/i, "")}</span>
      <span className="text-muted-text"> · {charter.stadium} · </span>
      <span className="italic text-muted-text">“{charter.motto}”</span>
    </p>
  );
}
