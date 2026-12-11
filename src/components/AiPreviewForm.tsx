"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { resize } from "./PhotoUploader";

/** Take a photo of the home, describe the work, and get an AI picture of it finished. */
export function AiPreviewForm({ work, example }: { work: string; example: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const file = (form.elements.namedItem("file") as HTMLInputElement).files?.[0];
    const prompt = String(new FormData(form).get("prompt") ?? "").trim();
    if (!file) return setError("Take or choose a photo first.");
    setBusy(true);
    setError(null);
    try {
      const { blob } = await resize(file);
      const fd = new FormData();
      fd.set("work", work);
      fd.set("prompt", prompt);
      fd.set("file", new File([blob], "home.jpg", { type: "image/jpeg" }));
      const res = await fetch("/api/visuals", { method: "POST", body: fd });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) setError(json.error ?? "Couldn't make the preview");
      else {
        form.reset();
        setPreview(null);
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't make the preview");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-2">
      <label className="btn-ghost inline-flex cursor-pointer items-center gap-2">
        📷 {preview ? "Change photo" : "Take a photo of the home"}
        <input
          name="file"
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            setPreview(f ? URL.createObjectURL(f) : null);
          }}
        />
      </label>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {preview && <img src={preview} alt="Photo to preview" className="max-h-48 rounded-lg" />}
      <textarea name="prompt" required minLength={4} maxLength={600} rows={2} className="input" placeholder={`What will the work look like? e.g. ${example}`} />
      <button className="btn" disabled={busy}>{busy ? "Making the preview… (up to a minute)" : "Show it finished (AI)"}</button>
      {error && <p className="text-sm text-bad">{error}</p>}
    </form>
  );
}
