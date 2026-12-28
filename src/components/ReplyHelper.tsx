"use client";

import { useRef, useState } from "react";

/** Saved replies and an AI suggestion that fill the reply box (nothing is sent until you press Send). */
export function ReplyHelper({ replies, first, business, suggest }: { replies: { label: string; text: string }[]; first: string; business: string; suggest: () => Promise<{ text?: string; error?: string }> }) {
  const ref = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const fill = (text: string) => {
    const box = ref.current?.closest("form")?.querySelector<HTMLTextAreaElement>('textarea[name="body"]');
    if (!box) return;
    box.value = text.replace(/\{first\}/g, first || "there").replace(/\{business\}/g, business);
    box.dispatchEvent(new Event("input", { bubbles: true }));
    box.focus();
  };
  return (
    <div ref={ref} className="flex flex-wrap items-center gap-1.5" data-reply-helper>
      <button type="button" className="btn-ghost text-xs" disabled={busy} data-suggest-reply onClick={async () => {
        setBusy(true); setErr("");
        const r: { text?: string; error?: string } = await suggest().catch(() => ({ error: "Couldn't reach the server." }));
        setBusy(false);
        if (r.text) fill(r.text); else setErr(r.error ?? "No suggestion.");
      }}>{busy ? "Writing…" : "✨ Suggest a reply"}</button>
      {replies.map((r) => <button key={r.label} type="button" className="rounded-full border border-line px-2.5 py-0.5 text-xs hover:bg-bg" onClick={() => fill(r.text)} data-quick-reply>{r.label}</button>)}
      {err && <span className="text-xs text-bad">{err}</span>}
    </div>
  );
}
