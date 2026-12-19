"use client";

import { useActionState, useState } from "react";
import { submitReview, type ReviewState } from "../review-actions";

/** Pick 1–5 stars, add a comment, send. */
export function ReviewForm({ token, color, name, business, done }: { token: string; color: string; name: string; business: string; done: boolean }) {
  const [state, action, pending] = useActionState<ReviewState, FormData>(submitReview.bind(null, token), null);
  const [stars, setStars] = useState(0);
  if (done || state?.ok)
    return (
      <div className="space-y-2" data-review-thanks>
        <h1 className="text-lg font-semibold">Thank you{name ? `, ${name}` : ""}! 🙏</h1>
        <p className="text-sm text-muted">Your review means a lot to {business}.</p>
      </div>
    );
  return (
    <form action={action} className="space-y-4" data-review-form>
      <div>
        <h1 className="text-lg font-semibold">How did we do{name ? `, ${name}` : ""}?</h1>
        <p className="text-sm text-muted">Your review helps {business} and the neighbours looking for someone to trust.</p>
      </div>
      <div className="flex gap-1" role="radiogroup" aria-label="Stars">
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className="cursor-pointer text-4xl leading-none" style={{ color: n <= stars ? color : "#d1d5db" }} aria-label={`${n} star${n === 1 ? "" : "s"}`}>
            <input type="radio" name="rating" value={n} className="sr-only" onChange={() => setStars(n)} data-star={n} required />★
          </label>
        ))}
      </div>
      <textarea name="comment" className="input min-h-28 w-full" maxLength={2000} placeholder="What went well? Anything we could do better?" />
      <label className="flex items-start gap-2 text-sm text-muted">
        <input type="checkbox" name="share" defaultChecked className="mt-0.5 h-4 w-4 shrink-0" data-review-share />
        <span>{business} may share my review on its website and social media (first name and last initial only).</span>
      </label>
      {state?.error && <p className="text-sm text-bad">{state.error}</p>}
      <button className="btn w-full" style={{ background: color }} disabled={pending}>{pending ? "Sending…" : "Send my review"}</button>
    </form>
  );
}
