/**
 * Publication checks for fictional social content (social/1). Stricter than opinion needs to be in
 * one way only: anything stated as fact must be on the record. Opinion, predictions, rumour and
 * satire are fine as long as they're labelled as what they are.
 *
 * A draft passes only if:
 * - every citation is a fact the speaker could know when writing (the knowledge passed in);
 * - it has no quotation marks (nobody is interviewed, so no quotes exist), no invented football
 *   minutes, and no scoreline that isn't official;
 * - its claims about results, table positions and chronology agree with the facts (claims.ts);
 * - its label suits its format (a rumour is labelled rumour; satire is labelled satire; a
 *   prediction about an unplayed match is hedged);
 * - rumour and gossip stay on transfers and selection: no invented private incidents;
 * - its text is presentable (no links, handles, markup or AI model names).
 */
import type { EditorialFacts, PostDraft, PostFormat, PostLabel } from "@autosoccer/contracts";
import { checkClaims, sentences } from "../editorial/claims.ts";
import { allowedScorelines, isFormation } from "../editorial/grounding.ts";
import { textProblems } from "../founding/validate.ts";

const QUOTES = /["“”«»]|(?:^|\s)'[^']{3,}'(?=\s|[.,;!?]|$)/;
const MINUTES = /\b\d{1,3}(?:st|nd|rd|th)[ -]minute\b|\bminute \d{1,3}\b/i;
const SCORELINE = /\b(\d{1,2})\s*[–—-]\s*(\d{1,2})\b/g;
const CERTAIN =
  /\bwill\s+(?:surely\s+|definitely\s+|certainly\s+)?(?:win|beat|lose|draw|score|start|play|be dropped|be benched)\b/i;
const HEDGE =
  /\b(?:predict(?:ion|s|ed)?|reckon|bet|could|might|may|if|expect(?:s|ed)?|likely|chance|perhaps|hope|should|think)\b/i;
/** Private incidents nobody may invent, even as rumour. */
const PRIVATE =
  /\b(fight|fought|row|argument|bust-up|scuffle|drunk|arrest(?:ed)?|affair|divorce|illness|sick|injur(?:y|ed|ies)|hospital|police|bribe|fixing|fixed)\b/i;

/** Which labels each format may carry. */
export const FORMAT_LABELS: Record<PostFormat, PostLabel[]> = {
  reaction: ["opinion", "prediction"],
  statement: ["statement"],
  watchalong: ["opinion"],
  "podcast-excerpt": ["opinion", "prediction"],
  analysis: ["analysis", "prediction"],
  "transfer-talk": ["rumour"],
  rumour: ["rumour"],
  satire: ["satire"],
  revisit: ["opinion", "analysis", "statement"],
};

export interface PostContext {
  format: PostFormat;
  label: PostLabel;
  /** Every fact the speaker may cite: official, and from before the post's knowledge cut-off. */
  knowledge: EditorialFacts;
  /** Fixture fact ids of unplayed fixtures the post looks ahead to (predictions only, never results). */
  upcoming?: string[];
}

export function checkPost(draft: PostDraft, ctx: PostContext): string[] {
  const errors: string[] = [];
  const ids = new Set(ctx.knowledge.facts.map((f) => f.id));
  if (!FORMAT_LABELS[ctx.format].includes(ctx.label))
    errors.push(`a ${ctx.format} post must be labelled ${FORMAT_LABELS[ctx.format].join(" or ")}`);
  for (const c of draft.citations)
    if (!ids.has(c.factId)) errors.push(`unknown fact id "${c.factId}": cite only facts you were given`);
  const factual = ctx.label !== "satire";
  if (factual && ctx.label !== "rumour" && draft.citations.length === 0)
    errors.push("cite at least one official fact for what you say happened");
  const text = `${draft.title}\n${draft.body}`;
  if (!draft.title.trim() || draft.title.length > 120) errors.push("title must be 1–120 characters");
  if (draft.body.trim().length < 20 || draft.body.length > 1400) errors.push("body must be 20–1400 characters");
  if (QUOTES.test(text)) errors.push("remove quotation marks: nobody was interviewed, so there's nothing to quote");
  if (MINUTES.test(text)) errors.push("don't invent football minutes: the simulator keeps its own clock");
  const allowed = allowedScorelines(ctx.knowledge);
  for (const m of text.matchAll(SCORELINE))
    if (!allowed.has(`${m[1]}-${m[2]}`) && !isFormation(text, m.index, m[0]))
      errors.push(`scoreline ${m[1]}–${m[2]} isn't an official score`);
  if (ctx.label === "rumour" || ctx.format === "rumour" || ctx.format === "transfer-talk") {
    if (PRIVATE.test(text))
      errors.push("rumours stay on transfers and selection: no private incidents, injuries or scandal");
  } else if (ctx.upcoming?.length) {
    for (const s of sentences(text))
      if (CERTAIN.test(s) && !HEDGE.test(s))
        errors.push(`that match hasn't been played: say "${s.length > 80 ? `${s.slice(0, 77)}…` : s}" as a prediction`);
  }
  if (factual) errors.push(...checkClaims(text, ctx.knowledge));
  errors.push(...textProblems("post", text.replace(/\n/g, " ")));
  return [...new Set(errors)];
}
