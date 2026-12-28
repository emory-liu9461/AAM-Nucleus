import { ImageResponse } from "next/og";
import type { Business, PostCard } from "@/db/schema";

/*
 * The simple graphics for filler posts: the business's colour, a short headline and a few lines, the name
 * and phone at the bottom. 1080×1350 (4:5) suits Instagram and Facebook feeds. Drawn on demand from the
 * card's text, so nothing is stored but the words.
 */

export const CARD_LAYOUTS: PostCard["layout"][] = ["tip", "checklist", "myth", "quote", "note"];
const plain = (s: string, n: number) => s.replace(/\p{Extended_Pictographic}|\uFE0F/gu, "").replace(/\s+/g, " ").trim().slice(0, n);

/** Keep only what fits: short headline, up to 5 short lines. */
export function cleanCard(c: Partial<PostCard>): PostCard | null {
  const layout = CARD_LAYOUTS.includes(c.layout as PostCard["layout"]) ? (c.layout as PostCard["layout"]) : "tip";
  const headline = plain(String(c.headline ?? ""), 120);
  if (!headline) return null;
  const lines = (Array.isArray(c.lines) ? c.lines : []).map((l) => plain(String(l), 110)).filter(Boolean).slice(0, 5);
  return { layout, headline, lines, kicker: c.kicker ? plain(String(c.kicker), 40) : undefined, byline: c.byline ? plain(String(c.byline), 40) : undefined };
}

function hex(c: string | null | undefined) {
  return /^#[0-9a-f]{6}$/i.test(c ?? "") ? c! : "#1f6feb";
}
/** Dark text on a light brand colour, white on a dark one. */
function ink(bg: string) {
  const n = parseInt(bg.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? "#111111" : "#ffffff";
}

export async function renderCard(b: Pick<Business, "name" | "color" | "phone">, c: PostCard): Promise<Buffer> {
  const bg = hex(b.color);
  const fg = ink(bg);
  const soft = fg === "#ffffff" ? "rgba(255,255,255,0.78)" : "rgba(0,0,0,0.7)";
  const quote = c.layout === "quote";
  const big = c.headline.length > 70 ? 64 : c.headline.length > 40 ? 78 : 92;
  const kicker = c.kicker ?? { tip: "Tip", checklist: "Checklist", myth: "Myth vs fact", quote: "What customers say", note: "" }[c.layout];
  const res = new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: bg, color: fg, padding: "90px 84px", fontFamily: "Noto Sans" }}>
        <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "center" }}>
        {kicker ? <div style={{ fontSize: 34, letterSpacing: 4, textTransform: "uppercase", color: soft, marginBottom: 36 }}>{kicker}</div> : null}
        <div style={{ display: "flex", fontSize: big, lineHeight: 1.12, fontWeight: 700 }}>{quote ? `“${c.headline}”` : c.headline}</div>
        {quote && c.byline ? <div style={{ display: "flex", fontSize: 40, marginTop: 34, color: soft }}>{`— ${c.byline}`}</div> : null}
        <div style={{ display: "flex", flexDirection: "column", marginTop: 56, gap: 26 }}>
          {(c.lines ?? []).map((l, i) => (
            <div key={i} style={{ display: "flex", fontSize: 42, lineHeight: 1.3 }}>
              {c.layout === "myth" ? (
                <div style={{ display: "flex", width: 150, flexShrink: 0, fontSize: 28, fontWeight: 700, letterSpacing: 2, color: soft, paddingTop: 10 }}>{i === 0 ? "MYTH" : i === 1 ? "FACT" : ""}</div>
              ) : (
                <div style={{ display: "flex", width: 64, flexShrink: 0, paddingTop: 14 }}>
                  <div style={{ width: c.layout === "checklist" ? 30 : 16, height: c.layout === "checklist" ? 30 : 16, border: c.layout === "checklist" ? `4px solid ${soft}` : "none", background: c.layout === "checklist" ? "transparent" : soft, borderRadius: c.layout === "checklist" ? 6 : 8, marginTop: c.layout === "checklist" ? 0 : 7 }} />
                </div>
              )}
              <div style={{ display: "flex", flex: 1 }}>{l}</div>
            </div>
          ))}
        </div>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", borderTop: `3px solid ${soft}`, paddingTop: 30, fontSize: 36 }}>
          <div style={{ display: "flex", fontWeight: 700 }}>{plain(b.name, 40)}</div>
          {b.phone ? <div style={{ display: "flex", color: soft }}>{plain(b.phone, 24)}</div> : null}
        </div>
      </div>
    ),
    { width: 1080, height: 1350 },
  );
  return Buffer.from(await res.arrayBuffer());
}
