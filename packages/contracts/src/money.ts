/**
 * How credits (Ȼ) read anywhere a person sees them: the currency symbol and a sensible
 * approximation, never a raw figure. "Ȼ2.5m", "Ȼ672k", "−Ȼ300k".
 */

/** "Ȼ1.25m", "Ȼ450k", "−Ȼ300k", "Ȼ500". */
export function formatCredits(n: number): string {
  const sign = n < 0 ? "−" : "";
  const a = Math.abs(n);
  if (a >= 999_500) return `${sign}Ȼ${(a / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}m`;
  if (a >= 1_000) return `${sign}Ȼ${Math.round(a / 1_000)}k`;
  return `${sign}Ȼ${a}`;
}

// A figure with a currency sign (Ȼ, the look-alike ₵, or C$), optionally already abbreviated.
const SIGNED = /(?:Ȼ|₵|C\$)\s?(\d[\d,]*(?:\.\d+)?)(?:\s?(k|m|bn)\b|\s?(?:million|thousand)\b)?(?:\s+credits\b)?/gi;
// A bare figure big enough to be money in a manager's prose: grouped (35,889) or 5+ digits (33333).
const BARE = /(?<![\w.,/:#-])(\d{1,3}(?:,\d{3})+|\d{5,})(?![\w.,]\d|[\w%])(?:\s+credits\b)?/g;

/**
 * Rewrites the amounts in AI-written text (a manager's reasons) to read as credits:
 * "low wage 33333 within 6724042 headroom" → "low wage Ȼ33k within Ȼ6.72m headroom",
 * "₵2,600,000 guide" → "Ȼ2.6m guide". Small numbers (overall 70, 9/9 starts) are left alone.
 */
export function tidyCredits(text: string): string;
export function tidyCredits(text: string | null | undefined): string | null | undefined;
export function tidyCredits(text: string | null | undefined): string | null | undefined {
  if (!text) return text;
  return text
    .replace(SIGNED, (whole, digits: string, unit?: string) => {
      const n = Number(digits.replace(/,/g, ""));
      if (!Number.isFinite(n)) return whole;
      const word = /million/i.test(whole) ? "m" : /thousand/i.test(whole) ? "k" : unit?.toLowerCase();
      if (word) return `Ȼ${digits}${word}`;
      return formatCredits(n);
    })
    .replace(BARE, (whole, digits: string) => {
      const n = Number(digits.replace(/,/g, ""));
      return Number.isFinite(n) ? formatCredits(n) : whole;
    });
}
