import { eq } from "drizzle-orm";
import { db, schema } from "@/db";

const join = (street?: string | null, town?: string | null) => {
  const a = street?.trim() ?? "", c = town?.trim() ?? "";
  if (a && c) return a.toLowerCase().includes(c.toLowerCase()) ? a : `${a}, ${c}`;
  // One line with the town in it ("12 Elm St, Whitby").
  return a.includes(",") && a.split(",").every((x) => x.trim().length > 1) ? a : null;
};

/**
 * Where the project is: the address given on the request itself (a returning customer may be
 * quoting another property), else the customer's address. "Street, Town", or null if incomplete.
 */
export async function projectPlace(p: { leadId?: string | null; contactId?: string | null }): Promise<string | null> {
  if (p.leadId) {
    const [l] = await db.select({ intake: schema.leads.intake }).from(schema.leads).where(eq(schema.leads.id, p.leadId));
    const own = join(l?.intake?.address, l?.intake?.city);
    if (own) return own;
  }
  if (p.contactId) {
    const [c] = await db.select({ address: schema.contacts.address, city: schema.contacts.city }).from(schema.contacts).where(eq(schema.contacts.id, p.contactId));
    return join(c?.address, c?.city);
  }
  return null;
}
