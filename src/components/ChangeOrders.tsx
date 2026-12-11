import type { Business, ChangeOrder, Contact } from "@/db/schema";
import { fmtDate, label, moneyExact } from "@/lib/format";
import { ActionForm } from "./ActionForm";
import { createChangeOrder, sendChangeOrderToCustomer, signChangeOrderHere, updateChangeOrder, voidChangeOrder } from "@/app/change-order-actions";
import { AskName } from "./AskName";

const PILL: Record<string, string> = {
  proposed: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  sent: "bg-accent/10 text-accent",
  accepted: "bg-good/15 text-good",
  declined: "bg-bad/15 text-bad",
  void: "bg-gray-500/15 text-muted",
};
const STATUS: Record<string, string> = { proposed: "Request: office to price and send", sent: "Waiting for customer", accepted: "Approved", declined: "Declined", void: "Cancelled" };

/**
 * A job's change orders: add one (crew or office), approve and send it, or have the customer sign on
 * this phone. Approved ones add to the job and go on the next invoice.
 */
export function ChangeOrders({ jobId, list, canSend, meId, b, c, totals }: {
  jobId: string;
  list: ChangeOrder[];
  canSend: boolean;
  meId: string;
  b: Pick<Business, "taxRate" | "taxLabel">;
  c: Pick<Contact, "phone" | "email" | "firstName">;
  totals?: { quoteTotal: number | null; changes: number; total: number | null };
}) {
  const tax = Number(b.taxRate ?? 0) > 0 ? `+ ${b.taxLabel || "tax"} ${Number(b.taxRate)}%` : "no tax set";
  return (
    <div className="space-y-3 text-sm">
      {list.length === 0 && <p className="text-muted">No change orders yet.</p>}
      {list.map((co) => {
        const mine = co.createdById === meId;
        return (
          <div key={co.id} className="space-y-2 rounded-lg border border-line p-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-semibold">{co.number}</span>
              <span className="font-medium">{co.title}</span>
              <span className={`pill text-[10px] ${PILL[co.status]}`}>{STATUS[co.status] ?? label(co.status)}</span>
              <span className="ml-auto font-semibold">{co.subtotal === 0 ? <span className="text-muted">To be priced</span> : moneyExact(co.amount)}</span>
            </div>
            {co.description && <p className="whitespace-pre-wrap text-xs text-muted">{co.description}</p>}
            <p className="text-xs text-muted">
              {co.subtotal === 0 ? "No price yet" : `${co.status === "proposed" && !canSend ? "Estimate " : ""}${moneyExact(co.subtotal)}${co.taxAmount ? ` + ${co.taxLabel} ${moneyExact(co.taxAmount)}` : ""}`}
              {co.status === "accepted" && co.signedName && ` · signed by ${co.signedName}${co.decidedAt ? ` on ${fmtDate(co.decidedAt)}` : ""}`}
              {co.status === "accepted" && (co.invoiceId ? " · invoiced" : " · not invoiced yet")}
              {co.status === "declined" && co.declineReason && ` · "${co.declineReason}"`}
            </p>
            {co.status === "proposed" && (canSend || mine) && (
              <details>
                <summary className="cursor-pointer text-xs text-accent">{canSend ? (co.subtotal === 0 ? "Set the price" : "Edit the price or wording") : "Edit"}</summary>
                <ActionForm action={updateChangeOrder.bind(null, co.id)} submit="Save" className="mt-2 grid gap-2 sm:grid-cols-3">
                  <label className="field sm:col-span-2">What<input className="input" name="title" defaultValue={co.title} required /></label>
                  <label className="field">Price before tax ($)<input className="input" name="price" inputMode="decimal" defaultValue={(co.subtotal / 100).toFixed(2)} required /></label>
                  <label className="field sm:col-span-3">Details<textarea className="input" name="description" rows={2} defaultValue={co.description ?? ""} /></label>
                </ActionForm>
              </details>
            )}
            {(co.status === "proposed" || co.status === "sent") && (
              <div className="flex flex-wrap items-start gap-2">
                {canSend ? (
                  <>
                    {co.subtotal !== 0 && (
                    <details>
                      <summary className="btn cursor-pointer list-none">{co.status === "sent" ? "Send the link again" : "Send updated price to the customer"}</summary>
                      <ActionForm action={sendChangeOrderToCustomer.bind(null, co.id)} submit="Send" pendingText="Sending…" className="mt-2 flex flex-wrap items-center gap-3">
                        <AskName contact={c} />
                        {c.phone && <label className="flex items-center gap-1.5"><input type="checkbox" name="sms" defaultChecked /> Text</label>}
                        {c.email && <label className="flex items-center gap-1.5"><input type="checkbox" name="email" defaultChecked={!c.phone} /> Email</label>}
                      </ActionForm>
                    </details>
                    )}
                    {co.subtotal !== 0 && <form action={signChangeOrderHere.bind(null, co.id)}><button className="btn-ghost">Customer signs on this phone</button></form>}
                  </>
                ) : (
                  <span className="text-xs text-muted">{co.status === "proposed" ? "Sent to the office. They'll price it and send it to the customer." : "The office sent the updated price to the customer."}</span>
                )}
                {(canSend || (mine && co.status === "proposed")) && (
                  <form action={voidChangeOrder.bind(null, co.id)}><button className="px-2 py-1.5 text-xs text-muted hover:text-bad">Cancel it</button></form>
                )}
              </div>
            )}
          </div>
        );
      })}
      {totals?.total != null && (
        <p className="text-xs text-muted">
          Original quote {moneyExact(totals.quoteTotal!)}{totals.changes ? ` + approved changes ${moneyExact(totals.changes)}` : ""} = <span className="font-semibold text-ink">{moneyExact(totals.total)}</span>
        </p>
      )}
      <details className="border-t border-line pt-2">
        <summary className="cursor-pointer font-medium text-accent">{canSend ? "+ Add a change order" : "+ Request a change order"}</summary>
        <ActionForm action={createChangeOrder.bind(null, jobId)} submit={canSend ? "Add change order" : "Send request to the office"} pendingText="Sending…" className="mt-2 grid gap-2 sm:grid-cols-3" resetOnSuccess>
          <label className="field sm:col-span-2">What the customer asked for<input className="input" name="title" required maxLength={200} placeholder="e.g. Paint the hallway closet" /></label>
          {canSend ? (
            <label className="field">Price before tax ($)<input className="input" name="price" inputMode="decimal" required placeholder="350" /><span className="font-normal">{tax}. Minus for a credit.</span></label>
          ) : (
            <label className="field">Your estimate ($, optional)<input className="input" name="price" inputMode="decimal" placeholder="e.g. 350" /><span className="font-normal">Before tax. The office sets the final price.</span></label>
          )}
          <label className="field sm:col-span-3">Details<textarea className="input" name="description" rows={2} maxLength={2000} placeholder="e.g. Walls and shelf, same colour as the hallway. Adds about half a day and 1 gallon." /></label>
          {!canSend && <p className="text-xs text-muted sm:col-span-3">The office prices it and sends the updated price to the customer for approval. You&apos;ll see it here and in the job&apos;s team chat.</p>}
        </ActionForm>
      </details>
    </div>
  );
}
