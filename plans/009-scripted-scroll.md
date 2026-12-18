# 009 Scripted scroll that arrives

**Blocking status:** none.

## Problem
KR-18 (hard). `site/src/app/globals.css` sets `html { scroll-behavior: smooth; }`, and the multi-step quote form scrolls itself back to the top when the visitor moves on. `site/src/components/IntakeForm.tsx:43`:
```ts
formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
```
The site also runs inside Nucleus's live preview (an iframe; see `TrackVisit` in `site/src/components/Tracking.tsx`, which checks `window.self !== window.top`). In embedded viewers a smooth `scrollIntoView` can fail to move, which leaves the visitor at the bottom of a new step.

## Target
Scroll smoothly, then confirm arrival: if `scrollY` hasn't changed after 400ms, jump to the target.

## Steps
1. In `IntakeForm.tsx`, replace line 43 with:
```ts
    const el = formRef.current;
    if (el) {
      const before = window.scrollY;
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      window.setTimeout(() => {
        if (window.scrollY === before && Math.abs(el.getBoundingClientRect().top) > 4) el.scrollIntoView({ block: "start" });
      }, 400);
    }
```

## Scope bounds
Do not remove `scroll-behavior: smooth` (anchor links such as `#quote` rely on it). Do not change step validation.

## Verification
On `/quote`, fill step 1 and press Next: the form's top comes into view. In Nucleus's website preview, the same happens.
