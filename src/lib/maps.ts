import { apiBase } from "./test-hooks";

/*
 * Driving distance and time from the business's starting location to a job, for a quote's travel.
 *   - Google Maps (Geocoding + Distance Matrix) when GOOGLE_MAPS_API_KEY is set;
 *   - otherwise OpenStreetMap: Nominatim to find the address and the public OSRM router for the drive;
 *   - and if the router can't be reached, the straight line × 1.3 at 60 km/h, marked as an estimate.
 * Only the two addresses are sent; nothing about the customer.
 */

export type Point = { lat: number; lng: number; label: string };
export type Drive = { km: number; minutes: number; source: "google" | "osm" | "straight line"; to: Point };

const UA = "Nucleus quote travel (https://github.com/)";
const TIMEOUT = 8000;

async function getJson(url: string, headers: Record<string, string> = {}) {
  const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json", ...headers }, signal: AbortSignal.timeout(TIMEOUT), cache: "no-store" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

const googleKey = () => process.env.GOOGLE_MAPS_API_KEY?.trim() || "";

/** Where an address is (null when it can't be found). */
export async function geocode(address: string): Promise<Point | null> {
  const q = address.trim().slice(0, 300);
  if (!q) return null;
  if (googleKey()) {
    const base = apiBase("GOOGLE_MAPS_API_BASE", "https://maps.googleapis.com");
    const j = await getJson(`${base}/maps/api/geocode/json?address=${encodeURIComponent(q)}&key=${encodeURIComponent(googleKey())}`);
    const r = j?.results?.[0];
    return r ? { lat: r.geometry.location.lat, lng: r.geometry.location.lng, label: r.formatted_address ?? q } : null;
  }
  const base = apiBase("GEOCODE_API_BASE", "https://nominatim.openstreetmap.org");
  const j = await getJson(`${base}/search?format=json&limit=1&q=${encodeURIComponent(q)}`);
  const r = Array.isArray(j) ? j[0] : null;
  return r ? { lat: Number(r.lat), lng: Number(r.lon), label: r.display_name ?? q } : null;
}

/** Kilometres in a straight line. */
export function straightKm(a: Pick<Point, "lat" | "lng">, z: Pick<Point, "lat" | "lng">) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(z.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(z.lat)) * Math.sin(rad(z.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** The drive from `from` to `to`, one way. */
export async function drive(from: Pick<Point, "lat" | "lng">, to: Point): Promise<Drive> {
  try {
    if (googleKey()) {
      const base = apiBase("GOOGLE_MAPS_API_BASE", "https://maps.googleapis.com");
      const j = await getJson(`${base}/maps/api/distancematrix/json?origins=${from.lat},${from.lng}&destinations=${to.lat},${to.lng}&mode=driving&key=${encodeURIComponent(googleKey())}`);
      const el = j?.rows?.[0]?.elements?.[0];
      if (el?.status === "OK") return { km: el.distance.value / 1000, minutes: el.duration.value / 60, source: "google", to };
    } else {
      const base = apiBase("ROUTE_API_BASE", "https://router.project-osrm.org");
      const j = await getJson(`${base}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=false`);
      const r = j?.routes?.[0];
      if (r) return { km: r.distance / 1000, minutes: r.duration / 60, source: "osm", to };
    }
  } catch (e) {
    console.error("maps route:", e instanceof Error ? e.message : e);
  }
  const km = straightKm(from, to) * 1.3;
  return { km, minutes: (km / 60) * 60, source: "straight line", to };
}

/** Distance and time from the starting location to a job address, rounded for a quote. */
export async function travelTo(start: { lat: number | null; lng: number | null; address: string }, address: string): Promise<(Drive & { from: Point }) | { error: string }> {
  if (!start.address.trim()) return { error: "Set your starting location first (Settings → Quotes)." };
  try {
    const from = start.lat != null && start.lng != null ? { lat: start.lat, lng: start.lng, label: start.address } : await geocode(start.address);
    if (!from) return { error: `Couldn't find your starting location "${start.address}". Check it in Settings → Quotes.` };
    const to = await geocode(address);
    if (!to) return { error: `Couldn't find "${address}" on the map. Check the address (street, town).` };
    const d = await drive(from, to);
    return { ...d, km: Math.round(d.km * 10) / 10, minutes: Math.max(5, Math.round(d.minutes / 5) * 5), from };
  } catch (e) {
    return { error: `The map service didn't answer (${e instanceof Error ? e.message : "error"}). Type the km and minutes instead.` };
  }
}
