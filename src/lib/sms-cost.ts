/*
 * Keeping texts cheap. Twilio bills each text per 160-character segment, but only while every
 * character is in the basic GSM-7 alphabet. One "smart" apostrophe, long dash, "·" or emoji
 * switches the whole text to Unicode, where a segment is only 70 characters: often 2-3x the cost.
 * So outgoing texts get plain punctuation before they're sent (letters, including French
 * accents, are left alone), and automated texts also drop emoji.
 */

// GSM 03.38 basic alphabet, plus the extension table (each of those counts as 2).
const GSM_BASIC = new Set(
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà",
);
const GSM_EXT = new Set("^{}\\[~]|€\f");

const REPLACE: [RegExp, string][] = [
  [/[‘’‚‛′´`]/g, "'"],
  [/[“”„‟″«»]/g, '"'],
  [/[‐‑‒–—―−]/g, "-"],
  [/…/g, "..."],
  [/\s?[·•‧∙]\s?/g, " - "],
  [/[  -   　\t]/g, " "],
  [/[​‌⁠﻿]/g, ""],
  [/×/g, "x"],
  [/™/g, "TM"],
  [/©/g, "(c)"],
  [/®/g, "(R)"],
];

const EMOJI = /(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u{1F3FB}-\u{1F3FF}︎️‍⃣])/gu;

/** Plain punctuation (and, for automated texts, no emoji), so the text stays in cheap GSM-7 segments. */
export function smsSafe(text: string, opts: { dropEmoji?: boolean } = {}) {
  let t = text;
  for (const [re, to] of REPLACE) t = t.replace(re, to);
  if (opts.dropEmoji) t = t.replace(EMOJI, "");
  return t.replace(/ {2,}/g, " ").replace(/ +\n/g, "\n").trim();
}

export type SegmentInfo = { encoding: "GSM-7" | "Unicode"; segments: number; chars: number; perSegment: number; culprits: string[] };

/** How many billable segments a text uses, and which characters (if any) force Unicode. */
export function smsSegments(text: string): SegmentInfo {
  const chars = [...text];
  const culprits = [...new Set(chars.filter((c) => !GSM_BASIC.has(c) && !GSM_EXT.has(c)))];
  if (!culprits.length) {
    const septets = chars.reduce((n, c) => n + (GSM_EXT.has(c) ? 2 : 1), 0);
    return { encoding: "GSM-7", chars: septets, segments: septets <= 160 ? 1 : Math.ceil(septets / 153), perSegment: septets <= 160 ? 160 : 153, culprits };
  }
  const units = text.length; // UTF-16 code units
  return { encoding: "Unicode", chars: units, segments: units <= 70 ? 1 : Math.ceil(units / 67), perSegment: units <= 70 ? 70 : 67, culprits };
}

/** Cut a text so it fits in `max` segments (on a word boundary where possible). */
export function fitSegments(text: string, max: number) {
  if (smsSegments(text).segments <= max) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (smsSegments(text.slice(0, mid) + "...").segments <= max) lo = mid;
    else hi = mid - 1;
  }
  const cut = text.slice(0, lo);
  const space = cut.lastIndexOf(" ");
  return (space > lo * 0.7 ? cut.slice(0, space) : cut).trimEnd() + "...";
}
