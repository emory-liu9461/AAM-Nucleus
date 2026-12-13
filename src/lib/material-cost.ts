import type { JobMaterial } from "@/db/schema";

/** A line's planned cost in cents: qty × cost each (a line with no qty counts as 1). Safe for client code. */
export const lineCostOf = (m: Pick<JobMaterial, "qty" | "unitCost">) => {
  if (m.unitCost == null) return 0;
  const q = Number(String(m.qty ?? "").replace(/[^0-9.]/g, ""));
  return Math.round((Number.isFinite(q) && q > 0 ? q : 1) * m.unitCost);
};
