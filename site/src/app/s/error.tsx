"use client";

/* Shown to visitors if a site can't load its content (e.g. Nucleus is down or being updated). It sits above
   the [site] layout so it also catches errors thrown while the layout loads the business. */
export default function SiteError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main style={{ minHeight: "70vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, fontFamily: "system-ui, sans-serif", textAlign: "center" }}>
      <div style={{ maxWidth: 440 }}>
        <h1 style={{ fontSize: 24, fontWeight: 700, margin: 0 }}>We&apos;ll be right back</h1>
        <p style={{ color: "var(--muted)", marginTop: 12 }}>This website is being updated. Please try again in a minute, or call us if it&apos;s urgent.</p>
        <button onClick={() => reset()} style={{ marginTop: 16, padding: "10px 18px", borderRadius: 8, border: "1px solid var(--field-line)", background: "var(--paper)", color: "var(--ink)", cursor: "pointer", fontWeight: 600 }}>Try again</button>
      </div>
    </main>
  );
}
