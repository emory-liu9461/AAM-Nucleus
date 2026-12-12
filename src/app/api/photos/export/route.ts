import { Zip, ZipPassThrough } from "fflate";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getSession } from "@/lib/session";
import { addDays, localDay } from "@/lib/calendar";
import { exportList, photoPolicy, savePhotoPolicy, stamp, zipSafe } from "@/lib/photo-archive";

export const maxDuration = 300;

const ext = (mime: string | null) => (mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg");
const KIND = { progress: "progress", signoff: "sign-off", receipt: "receipt" } as Record<string, string>;

/**
 * Owner-only: every photo taken between `from` and `to` (yyyy-mm-dd, both optional; no `from` means
 * from the beginning) as one zip, a folder per business and job. Photos are read one at a time so a
 * large export doesn't fill the server's memory. A complete export from the beginning (or carrying on
 * from the last one) moves "exported through", which lets the yearly clean-up erase those photos.
 */
export async function GET(req: Request) {
  const s = await getSession();
  if (!s || s.user.role !== "owner") return new Response("Only owners can export photos", { status: 403 });
  const url = new URL(req.url);
  const day = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const today = localDay(new Date(), "America/Toronto");
  const from = day(url.searchParams.get("from"));
  const to = day(url.searchParams.get("to")) ?? today;
  if (from && from > to) return new Response("The start date is after the end date", { status: 400 });
  const { jp, chat } = await exportList(from, to);
  const policy = await photoPolicy();
  // Continuous with what was exported before (or from the beginning): counts toward "exported through".
  const continuous = !from || (policy.exportedThrough ? from <= addDays(policy.exportedThrough, 1) : false);

  const used = new Set<string>();
  const unique = (path: string) => {
    let p = path, n = 2;
    while (used.has(p.toLowerCase())) p = path.replace(/(\.\w+)$/, ` (${n++})$1`);
    used.add(p.toLowerCase());
    return p;
  };
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const zip = new Zip((err, chunk, final) => {
        if (err) return controller.error(err);
        controller.enqueue(chunk);
        if (final) controller.close();
      });
      const add = (path: string, data: Uint8Array) => {
        const f = new ZipPassThrough(unique(path)); // photos are already compressed: store them as they are
        zip.add(f);
        f.push(data, true);
      };
      try {
        for (const p of jp) {
          const [row] = await db.select({ data: schema.jobPhotos.data }).from(schema.jobPhotos).where(eq(schema.jobPhotos.id, p.id));
          if (!row) continue;
          const job = zipSafe(`${p.number ? p.number + " " : ""}${p.job}`);
          add(`${zipSafe(p.biz)}/${job}/${stamp(p.at, p)} ${KIND[p.kind] ?? p.kind}${p.item ? " - " + zipSafe(p.item) : ""}.${ext(p.mime)}`, new Uint8Array(row.data));
        }
        for (const c of chat) {
          const [row] = await db.select({ data: schema.teamMessages.photo }).from(schema.teamMessages).where(eq(schema.teamMessages.id, c.id));
          if (!row?.data) continue;
          const where = c.job ? zipSafe(`${c.number ? c.number + " " : ""}${c.job}`) + "/Team chat" : "Team chat";
          add(`${zipSafe(c.biz)}/${where}/${stamp(c.at, c)}${c.body ? " - " + zipSafe(c.body.slice(0, 40)) : ""}.${ext(c.mime)}`, new Uint8Array(row.data));
        }
        const readme = `Nucleus photo export\nFrom: ${from ?? "the beginning"}\nTo: ${to}\nJob photos: ${jp.length}\nTeam chat photos: ${chat.length}\n\nOne folder per business and job. File names start with the date and time the photo was taken.\n`;
        add("README.txt", new TextEncoder().encode(readme));
        zip.end();
        if (continuous && !s.viewer && (!policy.exportedThrough || to > policy.exportedThrough)) await savePhotoPolicy({ exportedThrough: to });
      } catch (e) {
        controller.error(e);
      }
    },
  });
  const name = `Nucleus photos ${from ?? "start"} to ${to}.zip`;
  return new Response(stream, {
    headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
  });
}
