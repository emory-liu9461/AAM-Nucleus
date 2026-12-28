"use client";

/** Opens the ⌘K search (for touch screens and anyone who doesn't know the shortcut). */
export function SearchButton() {
  return (
    <button type="button" onClick={() => window.dispatchEvent(new Event("nucleus:search"))} className="flex items-center gap-2 rounded-lg border border-line px-2 py-1.5 text-sm text-muted hover:text-ink" data-open-search>
      🔍 Search <span className="ml-auto text-[11px]">⌘K</span>
    </button>
  );
}
