"use client";

import { useEffect, useMemo } from "react";

const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif";

/**
 * Pick photos two ways: take one with the camera, or choose several from the phone's gallery. They
 * collect into one list (shown as thumbnails, each removable) until the form is sent.
 */
export function PhotoPicker({ files, onChange, max = 10, disabled = false, takeLabel = "📷 Take photo", chooseLabel = "🖼️ Choose from gallery" }: { files: File[]; onChange: (f: File[]) => void; max?: number; disabled?: boolean; takeLabel?: string; chooseLabel?: string }) {
  const urls = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  const add = (e: React.ChangeEvent<HTMLInputElement>) => {
    const more = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (more.length) onChange([...files, ...more].slice(0, max));
  };
  const full = files.length >= max;
  return (
    <div className="min-w-0 space-y-2" data-photo-picker>
      <div className="flex flex-wrap gap-2">
        <label className={`btn-ghost cursor-pointer ${full || disabled ? "pointer-events-none opacity-50" : ""}`}>
          {takeLabel}
          <input type="file" accept={ACCEPT} capture="environment" className="sr-only" onChange={add} disabled={full || disabled} data-take-photo />
        </label>
        <label className={`btn-ghost cursor-pointer ${full || disabled ? "pointer-events-none opacity-50" : ""}`}>
          {chooseLabel}
          <input type="file" accept={ACCEPT} multiple className="sr-only" onChange={add} disabled={full || disabled} data-choose-photos />
        </label>
      </div>
      {files.length > 0 && (
        <div className="flex flex-wrap gap-1.5" data-picked={files.length}>
          {urls.map((u, i) => (
            <div key={u} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={u} alt={`Photo ${i + 1}`} className="h-16 w-16 rounded-md object-cover" />
              <button type="button" className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-bad text-xs text-white" aria-label={`Remove photo ${i + 1}`} onClick={() => onChange(files.filter((_, j) => j !== i))}>×</button>
            </div>
          ))}
          <span className="self-end text-xs text-muted">{files.length} photo{files.length === 1 ? "" : "s"}{full ? ` (max ${max})` : ""}</span>
        </div>
      )}
    </div>
  );
}
