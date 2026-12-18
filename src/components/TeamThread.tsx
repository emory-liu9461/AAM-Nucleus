import { fmtDateTime, label } from "@/lib/format";

type Msg = { id: string; body: string; userId: string | null; system?: boolean; createdAt: Date; hasPhoto: boolean; name: string | null; role: string | null };

/** Team chat messages: mine on the right, everyone else's on the left with their name and role. */
export function TeamThread({ messages, me, empty = "No messages yet." }: { messages: Msg[]; me: string; empty?: string }) {
  return (
    <div className="flex max-h-[60vh] flex-col-reverse overflow-y-auto bg-bg p-3">
      <div className="space-y-2">
        {messages.length === 0 && <p className="py-4 text-center text-xs text-muted">{empty}</p>}
        {messages.map((m) => {
          const mine = m.userId === me;
          if (m.system)
            return (
              <div key={m.id} className="mx-auto max-w-[90%] rounded-lg border border-dashed border-line bg-panel px-3 py-1.5 text-center text-xs text-muted">
                {m.body} <span className="whitespace-nowrap">· {fmtDateTime(m.createdAt)}</span>
              </div>
            );
          return (
            <div key={m.id} className={`flex flex-col ${mine ? "items-end" : "items-start"}`}>
              {!mine && <span className="mb-0.5 text-[11px] font-semibold text-muted">{m.name ?? "Former teammate"}{m.role === "crew" ? " · Field" : m.role === "provider" ? " · Third party" : m.role ? ` · ${label(m.role)}` : ""}</span>}
              <div className={`max-w-[85%] space-y-1 rounded-2xl px-3 py-1.5 text-sm ${mine ? "bg-accent text-white" : "border border-line bg-panel"}`}>
                {m.hasPhoto && (
                  <a href={`/api/team-messages/${m.id}/photo`} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/team-messages/${m.id}/photo`} alt="Photo" className="max-h-64 rounded-lg" loading="lazy" />
                  </a>
                )}
                {m.body && <div className="whitespace-pre-wrap">{m.body}</div>}
              </div>
              <span className="mt-0.5 text-[11px] text-muted">{fmtDateTime(m.createdAt)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
