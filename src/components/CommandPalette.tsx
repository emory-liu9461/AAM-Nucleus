"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Hit } from "@/app/search-actions";

/**
 * ⌘K / Ctrl+K (or "/"): jump anywhere. Type a name, phone, address or number to find a customer, job,
 * lead, quote or invoice, or a few words like "new lead", "schedule", "call prospects".
 */
export function CommandPalette({ businesses, search }: { businesses: { slug: string; name: string }[]; search: (q: string) => Promise<Hit[]> }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  // The business you're in comes first for the shortcuts.
  const here = typeof window !== "undefined" ? window.location.pathname.match(/^\/b\/([^/]+)/)?.[1] : undefined;
  const bizList = here ? [...businesses].sort((a) => (a.slug === here ? -1 : 1)) : businesses;
  const actions = useMemo<Hit[]>(() => bizList.slice(0, 3).flatMap((b) => {
    const tag = businesses.length > 1 ? ` · ${b.name}` : "";
    const base = `/b/${b.slug}`;
    return [
      { kind: "Go", title: `Today${tag}`, href: `${base}#today` },
      { kind: "New", title: `New lead${tag}`, href: `${base}/leads#new` },
      { kind: "Go", title: `Schedule${tag}`, href: `${base}/schedule` },
      { kind: "Go", title: `Inbox${tag}`, href: `${base}/inbox` },
      { kind: "Go", title: `Jobs${tag}`, href: `${base}/jobs` },
      { kind: "Go", title: `Invoices: overdue${tag}`, href: `${base}/invoices?view=overdue` },
      { kind: "Go", title: `Call prospects${tag}`, href: `${base}/social/prospects?view=call` },
      { kind: "Go", title: `Posts${tag}`, href: `${base}/social/posts` },
    ];
  }), [bizList, businesses.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName) || (e.target as HTMLElement)?.isContentEditable;
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) { e.preventDefault(); setOpen((o) => !o); }
      if (e.key === "Escape") setOpen(false);
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("nucleus:search", onOpen);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("nucleus:search", onOpen); };
  }, []);
  useEffect(() => { if (open) { setQ(""); setHits([]); setSel(0); setTimeout(() => input.current?.focus(), 0); } }, [open]);
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return; }
    const t = setTimeout(() => { search(q).then(setHits).catch(() => setHits([])); }, 200);
    return () => clearTimeout(t);
  }, [q, search]);

  if (!open) return null;
  const words = q.trim().toLowerCase();
  const shown = [...(words ? actions.filter((a) => a.title.toLowerCase().includes(words)) : actions.slice(0, 8)), ...hits].slice(0, 14);
  const go = (h: Hit | undefined) => { if (!h) return; setOpen(false); router.push(h.href); };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 pt-[12vh]" onClick={() => setOpen(false)} data-command-palette>
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-line bg-panel shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <input
          ref={input} value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(shown.length - 1, s + 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
            if (e.key === "Enter") { e.preventDefault(); go(shown[sel]); }
          }}
          className="w-full border-b border-line bg-transparent px-4 py-3 text-base outline-none" placeholder="Search customers, jobs, quotes… or type “new lead”"
        />
        <ul className="max-h-[50vh] overflow-y-auto py-1">
          {shown.map((h, i) => (
            <li key={h.kind + h.href + h.title}>
              <button type="button" onMouseEnter={() => setSel(i)} onClick={() => go(h)} className={`flex w-full items-baseline gap-3 px-4 py-2 text-left text-sm ${i === sel ? "bg-accent/10" : ""}`} data-hit={h.kind}>
                <span className="w-16 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-muted">{h.kind}</span>
                <span className="min-w-0 flex-1"><span className="block truncate">{h.title}</span>{h.sub && <span className="block truncate text-xs text-muted">{h.sub}</span>}</span>
              </button>
            </li>
          ))}
          {words.length >= 2 && !shown.length && <li className="px-4 py-3 text-sm text-muted">Nothing found.</li>}
        </ul>
        <div className="border-t border-line px-4 py-1.5 text-[11px] text-muted">↑↓ to move · Enter to open · Esc to close · ⌘K or / anywhere</div>
      </div>
    </div>
  );
}
