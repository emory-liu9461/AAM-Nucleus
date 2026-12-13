/** The "also delete the request" tick box on Delete job (job page and Jobs list). */
export function DeleteRequestBox({ compact = false }: { compact?: boolean }) {
  return compact ? (
    <label className="mr-3 inline-flex items-center gap-1.5 text-xs text-muted">
      <input type="checkbox" name="deleteRequest" data-delete-request /> also delete its request
    </label>
  ) : (
    <label className="flex items-start gap-2 text-muted">
      <input type="checkbox" name="deleteRequest" className="mt-0.5" data-delete-request />
      <span>Also delete the request it came from (and that request&apos;s other quotes), if no other job uses it. Left unticked, the request goes back to open and stops counting as won.</span>
    </label>
  );
}

/** The confirm prompt for Delete job. */
export const deleteJobConfirm = (job: { number: string | null; name: string }) => `Delete ${job.number ?? job.name} for good? Its plan, bookings, bills and quotes go too. This can't be undone.`;
