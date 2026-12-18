# unslop plans: website template (`site/`)

Audit run 2026-12-18 on the working tree after the Hallmark polish (uncommitted).

- Canon: `public-2026.11.06-1`, index checksum `2ff9cedd3abd8868acb8ea7c4fffa3b32cd6ed6971788ad3aca4a1a8d19ab78f`.
- Topics read over MCP: `process` (always), `interface` (`602ce866…`), `copy` (`eec7da27…`).
- Not verified by `canon-route.mjs`: its dependencies are not installed, so the checksums were not re-checked locally. This run is therefore **not a pass**, only findings.
- Detector: `skills/audit/scripts/detect.mjs` from unslop 1.0.3, on `site/src`. There are no detector bindings for this canon, so detector hits are reported as detector findings, not as canon verdicts.

Execute one plan at a time with `unslop execute plans/NNN-….md`. Design-system plans run first, because instance plans pull from them.

| # | Plan | Rule | Flags | Status |
|---|---|---|---|---|
| 001 | [Icons from the one set](001-icons-from-the-set.md) | ST-1, KR-11 | TOUCHES-DS | done (uncommitted) |
| 002 | [Palette classes to tokens](002-palette-classes-to-tokens.md) | B-2 | TOUCHES-DS | done (uncommitted) |
| 003 | [Press feedback at 0.96](003-press-scale.md) | KR-10 | TOUCHES-DS | done (uncommitted) |
| 004 | [Motion durations](004-motion-durations.md) | G-5, KR-16 | TOUCHES-DS | done (uncommitted) |
| 005 | [Service grids without icon tiles](005-service-grid-icon-tiles.md) | DEC-8 | **REQUIRES-APPROVAL** | done, route A (uncommitted) |
| 006 | [Priorities: no card inside a card](006-priorities-card-in-card.md) | DEC-3, DEC-2 | none | done (uncommitted) |
| 007 | [Border or shadow, not both](007-border-or-shadow.md) | DEC-4, KR-5, E-3 | none | done (uncommitted) |
| 008 | [Stat numbers without gradient text](008-gradient-stat-numbers.md) | DEC-9, D-3 | none | done (uncommitted) |
| 009 | [Scripted scroll that arrives](009-scripted-scroll.md) | KR-18 | none | done (uncommitted) |

Verification for every plan: `cd site && npx tsc --noEmit && npx next build`, then re-run the detector, and look at the rendered page of at least one business per theme the plan touches (Arcus, `aam-painting-co`, uses the fresh theme).
