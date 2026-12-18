# 003 Press feedback scales to 0.96

**Blocking status:** TOUCHES-DS (`site/src/app/globals.css`, button recipe). No owner decision.

## Problem
KR-10 (hard). `site/src/app/globals.css`, in `@layer components`:
```css
  .btn-primary:active, .btn-outline:active { transform: scale(0.97); }
```
The canon requires exactly `scale(0.96)`.

## Target
```css
  .btn-primary:active, .btn-outline:active { transform: scale(0.96); }
```

## Steps
1. Replace `scale(0.97)` with `scale(0.96)` on that line. No other edits.

## Scope bounds
Only that line.

## Verification
`grep -n "scale(0.9" site/src/app/globals.css` shows exactly one line, with `0.96`. Pressing the "Free quote" button shrinks it slightly and springs back.
