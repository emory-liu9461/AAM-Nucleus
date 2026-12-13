import type { Business, QuoteItems, QuoteTravel } from "@/db/schema";
import { quoteSettings } from "./quotes";
import { quoteTotals } from "./quote-math";
import { travelTo } from "./maps";

/**
 * Travel for a quote, worked out from the job address: km and driving minutes each way from the
 * business's starting location (OpenStreetMap), round trips from the on-site hours (one per crew-day),
 * with the business's vehicle, fuel and crew rates. Keeps whatever was already set by hand
 * (trips, crew, rates) and only refreshes the distance. Null when there's no start or no address.
 */
export async function travelFor(b: Business, items: QuoteItems, address: string, current?: QuoteTravel | null): Promise<QuoteTravel | null> {
  const s = quoteSettings(b);
  const to = address.trim();
  if (!s.startAddress.trim() || to.length < 4) return null;
  const r = await travelTo({ address: s.startAddress, lat: s.startLat, lng: s.startLng }, to).catch(() => null);
  if (!r || "error" in r) return null;
  const crew = Math.max(1, ...items.labour.map((l) => Number(l.workers) || 1));
  const onSite = quoteTotals({ ...items, travel: null }, { marginType: "percent", marginValue: "0", includeTax: false, taxRate: 0 }).onSiteHours;
  const base: QuoteTravel = current ?? {
    trips: Math.max(1, Math.ceil(onSite / (crew * 8))),
    workers: crew,
    minutes: s.travelMinutes,
    km: 0,
    perKm: s.perKm,
    rate: s.hourlyCost,
    fuelUse: s.fuelUse,
    fuelPrice: s.fuelPrice,
  };
  return { ...base, km: r.km, minutes: r.minutes, to, source: r.source };
}
