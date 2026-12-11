import { fmtDateTime } from "@/lib/format";
import { deleteVisual, setVisualOnQuote } from "@/app/field-actions";
import { geminiConfigured } from "@/lib/gemini";
import { AiPreviewForm } from "./AiPreviewForm";

type V = { id: string; prompt: string; ok: string | null; error: string | null; onQuote: boolean; createdAt: Date };

const EXAMPLES: [RegExp, string][] = [
  [/paint/i, "siding painted navy blue with white trim and a black front door"],
  [/clean/i, "windows, siding and driveway freshly cleaned, no stains or dirt"],
  [/roof/i, "new charcoal architectural shingle roof"],
  [/landscap|lawn/i, "fresh green lawn, trimmed hedges and new mulch beds"],
];

/** AI "after the work" previews for a request/job, with the form to make one. */
export function AiPreviews({ work, trade, visuals, quoteNote = true }: { work: string; trade: string; visuals: V[]; quoteNote?: boolean }) {
  const example = EXAMPLES.find(([re]) => re.test(trade))?.[1] ?? "the finished work, e.g. new siding in light grey";
  return (
    <div className="space-y-3">
      {geminiConfigured() ? (
        <AiPreviewForm work={work} example={example} />
      ) : (
        <p className="text-xs text-muted">AI previews need a Gemini API key (GEMINI_API_KEY). See the README.</p>
      )}
      {visuals.length > 0 && (
        <ul className="space-y-3 border-t border-line pt-3">
          {visuals.map((v) => (
            <li key={v.id} className="space-y-1.5">
              <div className="grid grid-cols-2 gap-2">
                <figure>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <a href={`/api/visuals/${v.id}/before`} target="_blank" rel="noreferrer"><img src={`/api/visuals/${v.id}/before`} alt="Before" className="aspect-[4/3] w-full rounded-lg object-cover" loading="lazy" /></a>
                  <figcaption className="text-xs text-muted">Before</figcaption>
                </figure>
                <figure>
                  {v.ok ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <a href={`/api/visuals/${v.id}/after`} target="_blank" rel="noreferrer"><img src={`/api/visuals/${v.id}/after`} alt="After (AI preview)" className="aspect-[4/3] w-full rounded-lg object-cover" loading="lazy" /></a>
                  ) : (
                    <div className="flex aspect-[4/3] items-center justify-center rounded-lg border border-dashed border-line p-2 text-center text-xs text-bad">{v.error ?? "No picture"}</div>
                  )}
                  <figcaption className="text-xs text-muted">After (AI preview)</figcaption>
                </figure>
              </div>
              <p className="text-xs"><span className="text-muted">{fmtDateTime(v.createdAt)} ·</span> {v.prompt}</p>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                {v.ok && (
                  <form action={setVisualOnQuote.bind(null, v.id, !v.onQuote)}>
                    <button className={v.onQuote ? "pill bg-good/15 text-good" : "pill bg-bg text-muted"} title="Click to change">{v.onQuote ? "✓ Shown on the quote" : "Not on the quote"}</button>
                  </form>
                )}
                <form action={deleteVisual.bind(null, v.id)}><button className="text-muted hover:text-bad">Delete</button></form>
              </div>
            </li>
          ))}
        </ul>
      )}
      {quoteNote && <p className="text-xs text-muted">Previews marked &quot;Shown on the quote&quot; appear on the customer&apos;s quote as Before / After, labelled as an AI illustration.</p>}
    </div>
  );
}
