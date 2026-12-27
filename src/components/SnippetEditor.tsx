"use client";

import { useState, useTransition } from "react";
import { DESC_MAX, DESC_MIN, TITLE_MAX, TITLE_MIN, snippetProblems } from "@/lib/snippet";

/** Edit the home page title + Google snippet with a live Google-style preview and rule checks. */
export function SnippetEditor({ slug, initial, fallbackTitle, url, city, service, generate }: {
  slug: string;
  initial: { title: string; description: string };
  fallbackTitle: string;
  url: string | null;
  city: string | null;
  service: string;
  generate: (slug: string) => Promise<{ title: string; description: string; ai: boolean }>;
}) {
  const [title, setTitle] = useState(initial.title);
  const [desc, setDesc] = useState(initial.description);
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const shownTitle = title.trim() || fallbackTitle;
  const problems = snippetProblems(shownTitle, desc, { city, service });
  const host = url ? url.replace(/^https?:\/\//, "").replace(/\/$/, "") : "yourdomain.com";
  const count = (n: number, min: number, max: number) => (
    <span className={`tabular-nums ${n > max || n < min ? "text-bad" : "text-good"}`}>{n}/{max}</span>
  );
  return (
    <div className="space-y-3" data-snippet>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-ghost" disabled={pending} onClick={() => start(async () => {
          const r = await generate(slug);
          setTitle(r.title); setDesc(r.description);
          setNote(r.ai ? "Written by AI and checked against Google's limits. Edit if you like, then press Save." : "Built from your business details (AI isn't set up or missed the limits). Edit if you like, then press Save.");
        })}>{pending ? "Writing…" : "✨ Generate SEO snippet"}</button>
        {note && <span className="text-xs text-muted">{note}</span>}
      </div>
      <div className="rounded-lg border border-line bg-white p-3 font-[arial,sans-serif] text-left" aria-label="Google preview">
        <div className="text-xs text-[#4d5156]">{host}</div>
        <div className="truncate text-lg leading-snug text-[#1a0dab]">{shownTitle.length > TITLE_MAX ? shownTitle.slice(0, TITLE_MAX - 1) + "…" : shownTitle}</div>
        <div className="text-sm text-[#4d5156]">{desc.length > DESC_MAX ? desc.slice(0, DESC_MAX - 1) + "…" : desc || <em>No description: Google will pick text from the page.</em>}</div>
      </div>
      <label className="field">
        <span className="flex justify-between">Title <span className="text-xs font-normal">{count(shownTitle.length, TITLE_MIN, TITLE_MAX)}</span></span>
        <input className="input" name="title" maxLength={70} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={fallbackTitle} />
      </label>
      <label className="field">
        <span className="flex justify-between">Description <span className="text-xs font-normal">{count(desc.length, DESC_MIN, DESC_MAX)}</span></span>
        <textarea className="input min-h-16" name="description" maxLength={170} value={desc} onChange={(e) => setDesc(e.target.value)} />
      </label>
      {problems.length ? (
        <ul className="space-y-0.5 text-xs text-bad">{problems.map((p) => <li key={p}>• {p}</li>)}</ul>
      ) : (
        <p className="text-xs text-good">✓ Meets Google&apos;s limits: title {TITLE_MIN}–{TITLE_MAX} characters with your service and city, description {DESC_MIN}–{DESC_MAX} with your city and a call to action.</p>
      )}
    </div>
  );
}
