import { deleteMedia, setMediaOnQuote } from "@/app/field-actions";
import { embedUrl, type MediaItem } from "@/lib/lead-media";
import { QuoteMediaForm } from "./QuoteMediaForm";

/** Walkthrough photos and the quote video for a request, with what's shown on the customer's quote. */
export function QuoteMedia({ work, media }: { work: string; media: MediaItem[] }) {
  const video = media.find((m) => m.kind === "video");
  const photos = media.filter((m) => m.kind === "photo");
  const Toggle = ({ m }: { m: MediaItem }) => (
    <div className="flex items-center gap-3 text-xs">
      <form action={setMediaOnQuote.bind(null, m.id, !m.onQuote)}><button className={m.onQuote ? "pill bg-good/15 text-good" : "pill bg-bg text-muted"} title="Click to change">{m.onQuote ? "✓ On the quote" : "Not on the quote"}</button></form>
      <form action={deleteMedia.bind(null, m.id)}><button className="text-muted hover:text-bad">Delete</button></form>
    </div>
  );
  return (
    <div className="space-y-3" data-quote-media>
      <QuoteMediaForm work={work} hasVideo={Boolean(video)} />
      {video && (
        <div className="space-y-1 border-t border-line pt-3">
          {video.url ? (
            <iframe src={embedUrl(video.url) ?? undefined} className="aspect-video w-full rounded-lg" allow="encrypted-media; picture-in-picture" allowFullScreen title="Quote video" />
          ) : (
            <video src={`/api/lead-media/${video.id}`} controls playsInline preload="metadata" className="aspect-video w-full rounded-lg bg-black" />
          )}
          <Toggle m={video} />
        </div>
      )}
      {photos.length > 0 && (
        <ul className="grid grid-cols-3 gap-2 border-t border-line pt-3 sm:grid-cols-4">
          {photos.map((m) => (
            <li key={m.id} className="space-y-1">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <a href={`/api/lead-media/${m.id}`} target="_blank" rel="noreferrer"><img src={`/api/lead-media/${m.id}`} alt={m.caption ?? "Walkthrough photo"} className={`aspect-square w-full rounded-lg object-cover ${m.onQuote ? "" : "opacity-50"}`} loading="lazy" /></a>
              <Toggle m={m} />
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted">Photos and the video marked &ldquo;On the quote&rdquo; show on the customer&apos;s quote. Pick a photo per option (Good / Better / Best) on the quote itself.</p>
    </div>
  );
}
