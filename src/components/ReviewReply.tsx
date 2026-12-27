"use client";

import { useActionState, useState, useTransition } from "react";
import type { FormState } from "@/app/auth-actions";

/** Reply to one Google review: AI draft, edit, post. */
export function ReviewReply({ draft, post }: { draft: () => Promise<string>; post: (s: FormState, f: FormData) => Promise<FormState> }) {
  const [text, setText] = useState("");
  const [drafting, start] = useTransition();
  const [state, action, pending] = useActionState(post, null);
  if (state?.ok) return <p className="text-sm text-good">{state.ok}</p>;
  return (
    <form action={action} className="space-y-2">
      <textarea className="input min-h-20 text-sm" name="reply" value={text} onChange={(e) => setText(e.target.value)} placeholder="Your public reply" maxLength={4000} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-ghost py-1 text-xs" disabled={drafting} onClick={() => start(async () => setText(await draft()))}>{drafting ? "Writing…" : "Draft with AI"}</button>
        <button className="btn py-1 text-xs" disabled={pending || text.trim().length < 5}>{pending ? "Posting…" : "Post reply on Google"}</button>
        {state?.error && <span className="text-xs text-bad">{state.error}</span>}
      </div>
    </form>
  );
}
