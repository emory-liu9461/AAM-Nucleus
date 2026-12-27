"use client";

/** Opens the suggested email in the owner's own mailbox (Gmail, Outlook or the default mail app) and marks it emailed. */
export function ProspectSend({ to, subject, body, onSent }: { to: string; subject: string; body: string; onSent: () => Promise<void> }) {
  const s = encodeURIComponent(subject), bd = encodeURIComponent(body), t = encodeURIComponent(to);
  const links: [string, string][] = [
    ["Gmail", `https://mail.google.com/mail/?view=cm&fs=1&to=${t}&su=${s}&body=${bd}`],
    ["Outlook", `https://outlook.office.com/mail/deeplink/compose?to=${t}&subject=${s}&body=${bd}`],
    ["Mail app", `mailto:${to}?subject=${s}&body=${bd}`],
  ];
  return (
    <div className="flex flex-wrap items-center gap-2" data-prospect-send>
      <span className="text-xs text-muted">Send from your mailbox:</span>
      {links.map(([name, href]) => (
        <a key={name} className="btn-ghost text-xs" href={href} target={name === "Mail app" ? undefined : "_blank"} rel="noreferrer" onClick={() => { void onSent(); }}>✉️ {name}</a>
      ))}
      <button type="button" className="text-xs text-accent hover:underline" onClick={() => { void navigator.clipboard.writeText(`${subject}\n\n${body}`); }}>Copy</button>
    </div>
  );
}
