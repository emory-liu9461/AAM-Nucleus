/** Shared layout for the legal pages (privacy, cookies, terms, accessibility). */
export function LegalPage({ updated, children }: { updated: string; children: React.ReactNode }) {
  return (
    <section className="py-14">
      <div className="wrap legal max-w-3xl">
        {children}
        <p className="mt-10 text-sm text-muted">Last updated {updated}.</p>
      </div>
    </section>
  );
}

export function H({ id, children }: { id?: string; children: React.ReactNode }) {
  return <h2 id={id} className="mb-2 mt-8 scroll-mt-28 text-xl font-bold text-ink">{children}</h2>;
}

/** Date the policy text last changed (update when the wording changes). */
export const POLICY_DATE = "December 8, 2026";
