"use client";

/**
 * The checkbox of an item that isn't done yet: instead of ticking it straight away it opens the
 * item's check-off steps (a picture, a note, the completion time), and the crew confirm there.
 */
export function OpenSignOff({ itemId, label }: { itemId: string; label: string }) {
  return (
    <button
      type="button"
      className="flex h-6 w-6 items-center justify-center rounded-md border-2 border-line bg-panel text-sm font-bold hover:border-good"
      aria-label={`Mark "${label}" done`}
      title="Check off: take a picture, leave a note, confirm the time"
      onClick={() => {
        const d = document.getElementById(`signoff-${itemId}`) as HTMLDetailsElement | null;
        if (!d) return;
        d.open = true;
        d.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }}
    />
  );
}
