"use client";

import { useEffect, useRef, useState, useTransition } from "react";

type Result = { error?: string; note?: string; customer?: string; saved?: boolean };
type Rec = { start(): void; stop(): void; continuous: boolean; interimResults: boolean; lang: string; onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null };

/**
 * Talk instead of typing: the phone's own speech-to-text (in the browser, nothing recorded or uploaded),
 * then one tap saves a tidy job note and drafts a customer update the crew can check and send.
 */
export function VoiceNote({ save, send, via }: { save: (said: string) => Promise<Result>; send: (state: null, form: FormData) => Promise<{ error?: string; ok?: string } | null>; via: string | null }) {
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const [supported, setSupported] = useState(true);
  const [res, setRes] = useState<Result | null>(null);
  const [draft, setDraft] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const rec = useRef<Rec | null>(null);
  const base = useRef("");

  useEffect(() => {
    const W = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec };
    if (!(W.SpeechRecognition ?? W.webkitSpeechRecognition)) setSupported(false);
  }, []);

  const toggle = () => {
    if (listening) { rec.current?.stop(); return; }
    const W = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec };
    const R = W.SpeechRecognition ?? W.webkitSpeechRecognition;
    if (!R) { setSupported(false); return; }
    const r = new R();
    r.continuous = true; r.interimResults = true; r.lang = navigator.language || "en-CA";
    base.current = text ? `${text.trim()} ` : "";
    r.onresult = (e) => {
      let finals = "", interim = "";
      for (let i = 0; i < e.results.length; i++) { const t = e.results[i][0].transcript; if (e.results[i].isFinal) finals += t; else interim += t; }
      setText(base.current + finals + interim);
    };
    r.onend = () => setListening(false);
    r.onerror = (e) => { setListening(false); if (e.error === "not-allowed") setRes({ error: "Allow the microphone for this site, or type the note." }); };
    rec.current = r; r.start(); setListening(true); setRes(null); setSent(null);
  };

  return (
    <section className="card space-y-2 text-sm" id="voice-note" data-voice-note>
      <div className="card-title mb-0">🎙️ Voice note</div>
      <p className="text-xs text-muted">Say what you did, what you found and what&apos;s next. It&apos;s saved on the job for the office, and you get a customer update to check before sending.{!supported && " (Your browser can't take dictation here: use the microphone key on your keyboard, or type.)"}</p>
      <div className="flex gap-2">
        {supported && <button type="button" onClick={toggle} className={`btn shrink-0 ${listening ? "bg-bad" : ""}`} data-voice-mic>{listening ? "■ Stop" : "● Talk"}</button>}
        <textarea className="input min-h-20 flex-1" value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Finished sanding the kitchen cabinets, two doors have water damage, need 2 more litres of primer, painting starts tomorrow" data-voice-text />
      </div>
      <button type="button" className="btn-ghost text-xs" disabled={pending || !text.trim() || listening} onClick={() => start(async () => { const r = await save(text); setRes(r); setDraft(r.customer ?? ""); if (r.saved) setText(""); })} data-voice-save>
        {pending ? "Saving…" : "Save note and draft a customer update"}
      </button>
      {res?.error && <p className="text-bad">{res.error}</p>}
      {res?.saved && (
        <div className="space-y-2 rounded-lg border border-line p-2" data-voice-result>
          <div className="text-xs font-semibold uppercase tracking-wide text-muted">Saved on the job</div>
          <p className="whitespace-pre-wrap">{res.note}</p>
          {res.customer === undefined && <p className="text-xs text-muted">(The AI isn&apos;t set up, so the note was saved as you said it and no update was drafted.)</p>}
          {res.customer === "" && <p className="text-xs text-muted">Nothing here the customer needs to hear, so no update was drafted.</p>}
          {res.customer && via && (
            <form className="space-y-1.5" action={(f) => start(async () => { const r = await send(null, f); setSent(r?.error ? `⚠️ ${r.error}` : r?.ok ?? "Sent."); })} data-voice-customer>
              <div className="text-xs font-semibold uppercase tracking-wide text-muted">Update for the customer (check it, then send)</div>
              <input type="hidden" name="via" value={via} />
              <textarea className="input" name="body" rows={4} value={draft} onChange={(e) => setDraft(e.target.value)} />
              <button className="btn text-xs" disabled={pending || !draft.trim() || Boolean(sent && !sent.startsWith("⚠️"))}>Send to the customer</button>
              {sent && <p className={sent.startsWith("⚠️") ? "text-bad" : "text-good"}>{sent}</p>}
            </form>
          )}
        </div>
      )}
    </section>
  );
}
