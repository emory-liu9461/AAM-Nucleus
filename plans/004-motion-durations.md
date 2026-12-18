# 004 Motion durations follow the weight of the action

**Blocking status:** TOUCHES-DS (`site/src/app/globals.css`, motion section). No owner decision.

## Problem
G-5 (detector, orange), KR-16 (hard). In `site/src/app/globals.css`, inside `@media (prefers-reduced-motion: no-preference)`:
```css
  .js .reveal { … transition: opacity 0.7s cubic-bezier(0.2, 0.7, 0.2, 1), transform 0.7s cubic-bezier(0.2, 0.7, 0.2, 1); }
  .js .reveal :is(ul, ol) > li { … transition: opacity 0.5s ease, transform 0.5s ease; }
  [data-photo] img { transition: transform 0.6s cubic-bezier(0.2, 0.7, 0.2, 1), filter 0.3s ease; }
```
The section reveal takes 700ms and each card a further 500ms, after a stagger of up to 400ms, so a card can still be fading in more than a second after it scrolls into view. Photo hover takes 600ms, long for direct feedback.

## Target
- `.js .reveal`: `opacity 0.4s cubic-bezier(0.2, 0.7, 0.2, 1), transform 0.4s cubic-bezier(0.2, 0.7, 0.2, 1)`
- `.js .reveal :is(ul, ol) > li`: `opacity 0.3s cubic-bezier(0.2, 0.7, 0.2, 1), transform 0.3s cubic-bezier(0.2, 0.7, 0.2, 1)`; stagger delays become 0.05s, 0.1s, 0.15s, 0.2s, then 0.25s for `n + 6`.
- `[data-photo] img`: `transform 0.16s ease-out, filter 0.16s ease-out`.

## Steps
1. Edit the three `transition` values and the five `transition-delay` values in that block exactly as above.

## Scope bounds
Do not change which elements reveal, the translate distances, or the reduced-motion block.

## Verification
Scroll the Arcus home page: sections settle within about half a second. Hovering a project photo responds at once. The detector reports 0 for G-5 on `globals.css`.
