# 008 Stat numbers without gradient text

**Blocking status:** none.

## Problem
DEC-9 (hard), detector D-3. The modern home's stats fill their numbers with the hero gradient. `site/src/components/HomeLayouts.tsx:~762`:
```tsx
<dd className="bg-clip-text text-5xl font-extrabold text-transparent" style={{ backgroundImage: GRADIENT.background }}>{x.n}</dd>
```
Gradient text isn't part of any theme's token set. The gradient is defined for hero and banner backgrounds only.

## Target
```tsx
<dd className="text-5xl font-extrabold text-brand">{x.n}</dd>
```

## Steps
1. Replace that `<dd …>` opening tag as shown: remove `bg-clip-text`, `text-transparent` and the `style` prop, and add `text-brand`.

## Scope bounds
Keep `GRADIENT` and its other uses (the hero, the bento's first card, the trust-point icons).

## Verification
Render a business with `theme: "modern"`: the stat numbers are solid brand colour. Build passes.
