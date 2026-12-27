"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { resize } from "./PhotoUploader";

const MAX_SECONDS = 60;

/** The best format this browser records that phones play back (MP4 first, WebM otherwise). */
function recordType() {
  const types = ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm;codecs=vp8,opus", "video/webm"];
  return typeof MediaRecorder !== "undefined" ? types.find((t) => MediaRecorder.isTypeSupported(t)) ?? "" : "";
}

async function send(fd: FormData) {
  const res = await fetch("/api/lead-media", { method: "POST", body: fd });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? "Upload failed");
}

/** Add walkthrough photos and a short personal video (recorded here, or a link) for the request's quote. */
export function QuoteMediaForm({ work, hasVideo }: { work: string; hasVideo: boolean }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [rec, setRec] = useState<{ left: number } | null>(null);
  const live = useRef<HTMLVideoElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const run = async (label: string, f: () => Promise<void>) => {
    setBusy(true); setMsg({ ok: label });
    try { await f(); setMsg({ ok: "Saved." }); router.refresh(); } catch (e) { setMsg({ error: e instanceof Error ? e.message : String(e) }); }
    setBusy(false);
  };

  const photos = (files: FileList | null) => files?.length && run("Uploading…", async () => {
    for (const [i, f] of [...files].slice(0, 12).entries()) {
      setMsg({ ok: `Uploading photo ${i + 1} of ${Math.min(12, files.length)}…` });
      const { blob } = await resize(f);
      const fd = new FormData(); fd.set("work", work); fd.set("file", new File([blob], "photo.jpg", { type: "image/jpeg" }));
      await send(fd);
    }
  });

  const videoFile = (files: FileList | null) => files?.[0] && run("Uploading the video…", async () => {
    const fd = new FormData(); fd.set("work", work); fd.set("file", files[0]); await send(fd);
  });

  const start = async () => {
    setMsg(null);
    const type = recordType();
    if (!type || !navigator.mediaDevices?.getUserMedia) return setMsg({ error: "This browser can't record video. Upload a short clip or paste a link instead." });
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 640 }, height: { ideal: 480 } }, audio: true });
    } catch {
      return setMsg({ error: "Allow the camera and microphone to record." });
    }
    if (live.current) { live.current.srcObject = stream; live.current.muted = true; void live.current.play(); }
    const chunks: Blob[] = [];
    // About 3.5 MB a minute, so a full minute still uploads.
    const r = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 400_000, audioBitsPerSecond: 48_000 });
    recorder.current = r;
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    r.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      if (live.current) live.current.srcObject = null;
      if (timer.current) clearInterval(timer.current);
      setRec(null);
      const blob = new Blob(chunks, { type: type.split(";")[0] });
      void run("Uploading the video…", async () => {
        const fd = new FormData(); fd.set("work", work); fd.set("file", new File([blob], type.startsWith("video/mp4") ? "video.mp4" : "video.webm", { type: type.split(";")[0] }));
        await send(fd);
      });
    };
    r.start(1000);
    let left = MAX_SECONDS;
    setRec({ left });
    timer.current = setInterval(() => {
      left -= 1;
      setRec({ left });
      if (left <= 0 && r.state === "recording") r.stop();
    }, 1000);
  };

  const link = (form: HTMLFormElement) => {
    const url = String(new FormData(form).get("url") ?? "").trim();
    if (url) void run("Saving the link…", async () => { const fd = new FormData(); fd.set("work", work); fd.set("url", url); await send(fd); form.reset(); });
  };

  return (
    <div className="space-y-3" data-quote-media-form>
      <label className={`btn-ghost inline-flex cursor-pointer ${busy ? "pointer-events-none opacity-50" : ""}`}>
        📷 Add photos of the home
        <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => { void photos(e.target.files); e.target.value = ""; }} />
      </label>
      <div className="space-y-2 rounded-lg border border-line p-3">
        <div className="text-sm font-medium">🎥 Personal video for the quote <span className="font-normal text-muted">(up to {MAX_SECONDS} s{hasVideo ? ", replaces the current one" : ""})</span></div>
        <p className="text-xs text-muted">Say hi by name, show what you found and what you&apos;d do. It plays at the top of their quote.</p>
        <video ref={live} className={rec ? "aspect-video w-full rounded-lg bg-black" : "hidden"} playsInline />
        <div className="flex flex-wrap items-center gap-2">
          {rec ? (
            <button type="button" className="btn bg-bad" onClick={() => recorder.current?.state === "recording" && recorder.current.stop()}>■ Stop ({rec.left}s left)</button>
          ) : (
            <button type="button" className="btn" disabled={busy} onClick={() => void start()} data-record-video>● Record video</button>
          )}
          <label className={`btn-ghost cursor-pointer ${busy || rec ? "pointer-events-none opacity-50" : ""}`}>
            Upload a clip
            <input type="file" accept="video/mp4,video/webm,video/quicktime" className="hidden" onChange={(e) => { void videoFile(e.target.files); e.target.value = ""; }} />
          </label>
        </div>
        <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); link(e.currentTarget); }}>
          <input name="url" type="url" className="input min-w-0 flex-1" placeholder="or paste a YouTube, Vimeo or Loom link (unlisted)" />
          <button className="btn-ghost" disabled={busy}>Use link</button>
        </form>
      </div>
      {msg && <p className={`text-sm ${msg.error ? "text-bad" : "text-muted"}`} role="status">{msg.error ?? msg.ok}</p>}
    </div>
  );
}
