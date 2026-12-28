"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

type Move = (eventId: string, fromDay: string, toDay: string) => Promise<{ ok?: string; error?: string; jobId?: string; tellCustomer?: boolean }>;

/** A booking card that can be dragged to another day. */
export function DragCard({ id, day, children }: { id: string; day: string; children: React.ReactNode }) {
  return (
    <div draggable onDragStart={(ev) => { ev.dataTransfer.setData("text/nucleus-event", JSON.stringify({ id, day })); ev.dataTransfer.effectAllowed = "move"; }} className="cursor-grab active:cursor-grabbing" data-drag-event={id}>
      {children}
    </div>
  );
}

/** A day on the week grid that bookings can be dropped on. */
export function DropDay({ day, move, slug, className, children }: { day: string; move: Move; slug: string; className: string; children: React.ReactNode }) {
  const router = useRouter();
  const [over, setOver] = useState(false);
  const [note, setNote] = useState<{ ok?: string; error?: string; jobId?: string; tellCustomer?: boolean } | null>(null);
  const [pending, start] = useTransition();
  return (
    <div
      className={`${className} ${over ? "ring-2 ring-accent" : ""} ${pending ? "opacity-60" : ""}`}
      data-drop-day={day}
      onDragOver={(ev) => { if (ev.dataTransfer.types.includes("text/nucleus-event")) { ev.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(ev) => {
        ev.preventDefault(); setOver(false);
        const raw = ev.dataTransfer.getData("text/nucleus-event");
        if (!raw) return;
        const { id, day: from } = JSON.parse(raw) as { id: string; day: string };
        if (from === day) return;
        start(async () => { const r = await move(id, from, day); setNote(r); router.refresh(); });
      }}
    >
      {children}
      {note && (note.ok || note.error) && (
        <div className={`mt-2 rounded-md p-1.5 text-[11px] ${note.error ? "bg-bad/10 text-bad" : "bg-good/10"}`} data-drop-note>
          {note.error ?? note.ok}
          {note.jobId && <> <Link className="font-medium text-accent hover:underline" href={`/b/${slug}/go/job/${note.jobId}`}>{note.tellCustomer ? "Send the new dates to the customer →" : "Check the plan →"}</Link></>}
        </div>
      )}
    </div>
  );
}
