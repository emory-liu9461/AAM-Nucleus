"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { resize } from "./PhotoUploader";

/** Write in a team chat thread: text and/or one photo. Also refreshes the thread every 20s. */
export function TeamChatForm({ thread, placeholder = "Message the team…" }: { thread: string; placeholder?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [photoName, setPhotoName] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 20000);
    return () => clearInterval(t);
  }, [router]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const body = String(new FormData(form).get("body") ?? "").trim();
    const file = (form.elements.namedItem("file") as HTMLInputElement).files?.[0];
    if (!body && !file) return;
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.set("thread", thread);
      fd.set("body", body);
      if (file) {
        const { blob } = await resize(file);
        fd.set("file", new File([blob], "photo.jpg", { type: "image/jpeg" }));
      }
      const res = await fetch("/api/team-messages", { method: "POST", body: fd });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? "Couldn't send");
      form.reset();
      setPhotoName(null);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-2 border-t border-line p-3">
      <textarea
        name="body"
        rows={2}
        maxLength={2000}
        className="input"
        placeholder={placeholder}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(pointer: fine)").matches) {
            e.preventDefault();
            formRef.current?.requestSubmit();
          }
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <label className="btn-ghost cursor-pointer text-sm">
          📷 {photoName ? "Photo added" : "Photo"}
          <input name="file" type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => setPhotoName(e.target.files?.[0]?.name ?? null)} />
        </label>
        <button className="btn ml-auto" disabled={busy}>{busy ? "Sending…" : "Send"}</button>
      </div>
      {error && <p className="text-sm text-bad">{error}</p>}
    </form>
  );
}
