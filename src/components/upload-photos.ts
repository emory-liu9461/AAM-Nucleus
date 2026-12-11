import { resize } from "./PhotoUploader";

/** Upload photos for a job (resized in the browser first); returns their ids. kind: progress | signoff | receipt. */
export async function uploadJobPhotos(slug: string, jobId: string, files: File[], kind: string, progress?: (msg: string) => void) {
  const ids: string[] = [];
  for (const [k, f] of files.entries()) {
    progress?.(`Uploading photo ${k + 1} of ${files.length}…`);
    const { blob, width, height } = await resize(f);
    const fd = new FormData();
    fd.set("b", slug);
    fd.set("job", jobId);
    fd.set("kind", kind);
    fd.set("file", new File([blob], "photo.jpg", { type: "image/jpeg" }));
    fd.set("width", String(width));
    fd.set("height", String(height));
    const res = await fetch("/api/job-photos", { method: "POST", body: fd });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error ?? "Upload failed");
    ids.push(json.id);
  }
  return ids;
}
