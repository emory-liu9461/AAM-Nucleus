# 002 Tailwind palette classes become token utilities

**Blocking status:** TOUCHES-DS (`site/src/app/globals.css`, the `:root` and `@theme inline` blocks). No owner decision.

## Problem
B-2 (detector, red), 149 hits across `site/src`. The template has a token system (`--ink`, `--muted`, `--line`, `--surface`, `--paper`, `--night`, `--on-night` in `globals.css`), but components still reach for Tailwind's stock palette:

| Class family | Hits | Meaning in this template |
|---|---|---|
| `bg-white`, `hover:bg-white` | ~70 | card and control surfaces |
| `text-white`, `border-white/…`, `ring-white`, `divide-white/…`, `hover:text-white`, `group-hover:text-white`, `peer-checked:text-white` | ~85 | text and lines on brand or dark fills |
| `shadow-slate-900/…`, `hover:shadow-slate-900/…` | 15 | shadow tint |
| `bg-black/…`, `hover:bg-black/…`, `from-black`, `shadow-black/…` | 8 | lightbox backdrop, photo scrims |
| `text-red-700` | 3 | form errors |
| `text-amber-500` | 1 | review stars (`Icon.tsx`, `Stars`) |

Example, `site/src/app/s/[site]/quote/page.tsx:25`: `rounded-2xl border border-line bg-white p-6 shadow-xl shadow-slate-900/5`.

## Target
New tokens in `globals.css`. Add these to the `:root` block:
```css
  --raised: #fff;
  --danger: #b42318;
  --star: #e8a317;
```
Add these to `@theme inline`:
```css
  --color-raised: var(--raised);
  --color-danger: var(--danger);
  --color-star: var(--star);
```
(`--color-night` and `--color-on-night` exist already.)

Then replace, keeping any `/opacity` suffix and any variant prefix (`hover:`, `group-hover:`, `peer-checked:`):
- `bg-white` → `bg-raised` (named `raised`, not `card`: Hallmark's checker reads any `card` class as a card container)
- `text-white`, `border-white`, `ring-white`, `divide-white` → `text-on-night`, `border-on-night`, `ring-on-night`, `divide-on-night`
- `shadow-slate-900` → `shadow-ink`
- `bg-black`, `from-black`, `shadow-black` → `bg-night`, `from-night`, `shadow-night`
- `text-red-700` → `text-danger`
- `text-amber-500` → `text-star`

## Repo conventions
`bg-night` and `text-on-night` are already used this way in `site/src/components/Header.tsx:79` (`site-header sticky top-0 z-40 bg-night text-white`, whose `text-white` this plan also converts).

## Steps
1. Add the tokens above to `site/src/app/globals.css`.
2. In `site/src/app/globals.css`, convert the `@apply` lists in `.btn-primary`, `.btn-outline` and `.input` the same way.
3. Run, from `site/src`, one replacement per family with word boundaries, for example:
   `grep -rlE '\b(bg|text|border|ring|divide|from|shadow)-(white|black|slate-900|red-700|amber-500)\b' components app | xargs sed -i -E 's/\bbg-white\b/bg-card/g; s/\b(text|border|ring|divide)-white\b/\1-on-night/g; s/\bshadow-slate-900\b/shadow-ink/g; s/\b(bg|from|shadow)-black\b/\1-night/g; s/\btext-red-700\b/text-danger/g; s/\btext-amber-500\b/text-star/g'`
4. Keep CRLF line endings. `git diff --stat` must show only real changes: no file whose diff is line endings only.

## Scope bounds
No change to class names other than the palette ones. Do not touch `HomeLayouts.tsx`'s inline `style=` gradients (they already use tokens) or anything outside `site/src`.

## Verification
- The detector reports 0 for B-2.
- Build passes.
- Screenshots of the Arcus home page and service page at 1440 match the pre-change shots in `.hallmark/shots/`. `--card` is `#fff` and `--on-night` is `#fdfdfc`, so no visible change is expected; any visible difference is a regression to investigate.
