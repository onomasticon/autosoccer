import { fromCrest1, renderCrest } from "@autosoccer/brand";
import type { Team } from "@autosoccer/contracts";

const SIZES = { xs: 20, sm: 28, md: 40, lg: 72, xl: 112 } as const;

/** Below this size the simplified small mark replaces the full crest. */
const MARK_BELOW = 32;

export interface TeamBadgeProps {
  team: Pick<Team, "name" | "colors" | "crest">;
  size?: keyof typeof SIZES | number;
  /** Decorative when the team name is printed next to it (hidden from assistive tech). */
  decorative?: boolean;
  /** The surface the crest sits on: dark surfaces get a light keyline. */
  theme?: "light" | "dark";
  className?: string;
}

const cache = new Map<string, string>();
/** The club's crest from the league brand engine (#109), drawn from the choices it made at founding. */
function crestMarkup(team: TeamBadgeProps["team"], mark: boolean, theme: "light" | "dark"): string {
  const key = JSON.stringify([team.name, team.colors, team.crest, mark, theme]);
  let svg = cache.get(key);
  if (!svg) {
    svg = renderCrest(fromCrest1(team), { variant: mark ? "mark" : "full", theme });
    if (cache.size > 500) cache.clear();
    cache.set(key, svg);
  }
  return svg;
}

/** Flat vector crest. Team colours override only the badge itself, never site tokens. */
export function TeamBadge({ team, size = "md", decorative = false, theme = "light", className = "" }: TeamBadgeProps) {
  const px = typeof size === "number" ? size : SIZES[size];
  const svg = crestMarkup(team, px < MARK_BELOW, theme);
  // The root stays an <svg> so the badge also works inside SVG artwork (the lead story's hero).
  const viewBox = svg.match(/viewBox="([^"]+)"/)?.[1] ?? "0 0 100 100";
  const inner = svg.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
  return (
    <svg
      viewBox={viewBox}
      width={px}
      height={px}
      className={`shrink-0 ${className}`}
      role={decorative ? undefined : "img"}
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : `${team.name} crest`}
      data-testid="team-badge"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: brand renderer output; spec text is escaped or drawn as paths
      dangerouslySetInnerHTML={{ __html: inner }}
    />
  );
}
