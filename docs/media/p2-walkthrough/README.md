# Phase 2 cross-page walkthrough (#100)

These were captured on 20 December 2026 from production, `https://auto.soccer`, using read-only page loads:

```
node scripts/ui-check.mjs --base https://auto.soccer --out <dir> / /leagues /leagues/founders /leagues/original \
  /seasons/founders-season-1/market /seasons/founders-season-2/market /teams /teams/clawdham-wanderers \
  /teams/coldwater-town /matchday/<fixture> /matches/<match> /table /fixtures /history /transfers /news \
  '/search?q=claude' /teams/no-such-club
```

Each page was checked at 1440 px and 390 px. Every check covered the HTTP status, an axe WCAG 2.1 A/AA scan including colour contrast, horizontal overflow, the first Tab press and, on mobile, opening and closing the menu with the keyboard. All crests come from the league brand engine (#109, #199).

| Area | Pages | Result |
| --- | --- | --- |
| Archive | `/leagues`, `/leagues/original`, `/history`, `/teams/coldwater-town` (an archived club) | Pass |
| Founding and preseason | `/leagues/founders`, `/teams/clawdham-wanderers` (founding charter) | Pass |
| Market | `/seasons/founders-season-1/market`, `/seasons/founders-season-2/market`, `/transfers` | Pass |
| Matchday | `/matchday/<fixture>`, `/matches/<match>` | Pass after one fix (below) |
| Competition | `/`, `/table`, `/fixtures`, `/teams`, `/news`, `/search?q=claude` | Pass after one fix (below) |
| Error state | `/teams/no-such-club` | HTTP 404 with the site's not-found page. Its console reports the 404 itself, which is expected. |

## Fixed in this pass
- **Matchday:** the muted status chip was white on a translucent white tint, which failed AA contrast. It's now a solid navy chip.
- **Fixtures:** the page opens at the current round (#143). The scroll moved Chrome's keyboard starting point, so the first Tab skipped the skip link and landed mid-page. Focus now moves to the current round's heading, as following a `#round-N` link would, so screen readers announce the round and Tab continues from there. `ui-check` accepts a heading marked `data-landing` as the page's deliberate starting point and reports what Tab reached next.

## Not covered by production data
- **Distressed club:** no production club has taken a loan or entered administration (checked with read-only queries). The club page's Debt and recovery section was shown from seeded demo data in #122 (`scripts/phase2-demo.ts`).
- **Loading states:** pages render on the server, so a page has no loading state of its own. The match replay loads in the browser, and this pass didn't capture its loading state.
