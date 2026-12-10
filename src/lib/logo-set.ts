import sharp from "sharp";
import type { Business } from "@/db/schema";
import { INK, arcusLogo, onDark, splitName, text, type LogoVariant } from "@/lib/arcus-logo";
import { BRAND_LOGOS, logoAccent, logoFor, publicSite } from "@/lib/site-defaults";
import { zip } from "@/lib/zip";

/*
 * A business's full logo set, built from its current name and colour (so it's always up to date):
 * SVG logos, transparent PNG logos, a profile picture that survives the circle crop, a square logo
 * on white, a Facebook cover and a LinkedIn banner. Text is drawn as outlines, so no fonts are needed.
 */

export type Spec = { name: string; accent: string };

/** The name and keystone colour the business's logo is drawn with, or null if it has no Arcus logo. */
export function logoSpec(b: Business): Spec | null {
  const key = logoFor(b);
  if (!key) return null;
  if (key === "auto") return { name: b.name, accent: logoAccent(b) };
  const preset = BRAND_LOGOS.find((l) => l.key === key);
  if (!preset) return null;
  return { name: preset.key === "arcus" ? "Arcus" : preset.name, accent: preset.key === "arcus" ? "#0F8B8D" : preset.accent };
}

const box = (svg: string) => {
  const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  return { w: Number(m?.[1] ?? 100), h: Number(m?.[2] ?? 100) };
};
/** Place an SVG logo inside another SVG at (x, y), w wide. */
function place(svg: string, x: number, y: number, w: number) {
  const { w: vw, h: vh } = box(svg);
  const h = (w * vh) / vw;
  const inner = svg.replace(/^<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "").replace(/<title>.*?<\/title>/, "");
  return { svg: `<svg x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" viewBox="0 0 ${vw} ${vh}">${inner}</svg>`, h };
}
const page = (w: number, h: number, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
const png = (svg: string) => sharp(Buffer.from(svg), { density: 72 }).png({ compressionLevel: 9 }).toBuffer();

/** Banner text is drawn from the logo font, which has capitals, digits and & ' + , - . / only. */
const caps = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9 &'+,\-./]/g, "").replace(/\s+/g, " ").trim();

/*
 * Cover/banner images. Facebook shows only a middle strip of the cover on computers (and crops the sides
 * on phones), and its round profile picture covers the bottom centre (bottom left on LinkedIn). So the
 * logo and text sit in the middle band, to the sides of that circle:
 *   facebook: logo on the left, tagline and badge on the right, centre left clear
 *   linkedin: logo, tagline and badge together on the right, left side clear
 */
export function banner(W: number, H: number, s: Spec, tagline: string, pill: string, layout: "facebook" | "linkedin" = "facebook") {
  const white = arcusLogo(s.name, s.accent, "white");
  const fb = layout === "facebook";
  const midY = H * (fb ? 0.47 : 0.46);
  // Tagline: one line if it fits, else two (split at "&"), shrinking only if needed.
  // Phones crop about 4% off each side of a Facebook cover, so keep text inside 8%–90%.
  const zoneW = fb ? W * 0.34 * 0.88 : W * 0.4;
  let tagSize = fb ? H * 0.05 : H * 0.085;
  const words = caps(tagline);
  let lines = [words];
  if (text("600", words, tagSize, 0.1).width > zoneW && words.includes(" & ")) {
    const [a, ...b] = words.split(" & ");
    lines = [`${a} &`, b.join(" & ")];
  }
  while (Math.max(...lines.map((l) => text("600", l, tagSize, 0.1).width)) > zoneW && tagSize > 10) tagSize *= 0.92;
  const tag = lines.map((l) => text("600", l, tagSize, 0.1));
  let pillSize = fb ? H * 0.032 : H * 0.052;
  while (text("700", caps(pill), pillSize, 0.1).width + pillSize * 2.2 > zoneW && pillSize > 8) pillSize *= 0.94;
  const pl = text("700", caps(pill), pillSize, 0.1);
  const padX = pillSize * 1.1, padY = pillSize * 0.62;
  const pillW = pl.width + padX * 2, pillH = pillSize + padY * 2;
  const lineH = tagSize * 1.35, gap = fb ? H * 0.045 : H * 0.06;
  const textH = tag.length * lineH + gap + pillH;

  const body: string[] = [
    `<defs><radialGradient id="a" cx="0.85" cy="1.1" r="0.75"><stop offset="0" stop-color="${s.accent}" stop-opacity="0.45"/><stop offset="1" stop-color="${s.accent}" stop-opacity="0"/></radialGradient>`,
    `<radialGradient id="b" cx="0" cy="0" r="0.7"><stop offset="0" stop-color="#2a3f55"/><stop offset="1" stop-color="#2a3f55" stop-opacity="0"/></radialGradient></defs>`,
    `<rect width="${W}" height="${H}" fill="${INK}"/><rect width="${W}" height="${H}" fill="url(#b)"/><rect width="${W}" height="${H}" fill="url(#a)"/>`,
    `<path d="M${W * 0.62} ${H * 1.02} A${W * 0.2} ${W * 0.2} 0 0 1 ${W * 1.02} ${H * 1.02}" fill="none" stroke="#fff" stroke-opacity="0.06" stroke-width="${W * 0.04}"/>`,
    `<rect y="${H - H * 0.022}" width="${W}" height="${H * 0.022}" fill="${s.accent}"/>`,
  ];
  const drawText = (x: number, y: number, align: "left" | "right" | "center", width: number) => {
    const ax = (w: number) => (align === "left" ? x : align === "right" ? x + width - w : x + (width - w) / 2);
    tag.forEach((t, k) => body.push(`<g transform="translate(${ax(t.width).toFixed(1)} ${(y + k * lineH + tagSize * 0.8).toFixed(1)})" fill="#fff" fill-opacity="0.9">${t.svg}</g>`));
    const py = y + tag.length * lineH + gap;
    body.push(`<rect x="${ax(pillW).toFixed(1)}" y="${py.toFixed(1)}" width="${pillW.toFixed(1)}" height="${pillH.toFixed(1)}" rx="${(pillH / 2).toFixed(1)}" fill="${s.accent}"/>`);
    body.push(`<g transform="translate(${(ax(pillW) + padX).toFixed(1)} ${(py + padY + pillSize * 0.8).toFixed(1)})" fill="#fff">${pl.svg}</g>`);
  };
  if (fb) {
    // Two mirror-image zones either side of the profile circle (8%–42% and 58%–92%):
    // the logo is centred in the left one, the text block in the right one, both on the same centre line.
    const zone = W * 0.34, leftZone = W * 0.08, rightZone = W * 0.58;
    // Same width on both sides, so the margins and the gaps to the centre match exactly.
    const blockW = Math.max(...tag.map((t) => t.width), pillW);
    const logoW = Math.min(zone * 0.95, Math.max(zone * 0.6, blockW));
    const logo = place(white, 0, 0, logoW);
    body.push(place(white, leftZone + (zone - logoW) / 2, midY - logo.h / 2, logoW).svg);
    body.push(`<rect x="${(W * 0.5 - 1).toFixed(1)}" y="${(midY - H * 0.12).toFixed(1)}" width="2" height="${(H * 0.24).toFixed(1)}" fill="#fff" fill-opacity="0.12"/>`);
    drawText(rightZone + (zone - blockW) / 2, midY - textH / 2, "left", blockW);
  } else {
    // Everything right-aligned in the right 45%.
    const logoW = W * 0.3;
    const logo = place(white, 0, 0, logoW);
    const total = logo.h + gap + textH;
    const top = midY - total / 2;
    const right = W * 0.95;
    body.push(place(white, right - logoW, top, logoW).svg);
    drawText(right - zoneW, top + logo.h + gap, "right", zoneW);
  }
  return page(W, H, body.join(""));
}

export async function logoSet(b: Business) {
  const s = logoSpec(b);
  if (!s) return null;
  const slug = splitName(s.name).sub ? `arcus-${splitName(s.name).sub.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}` : "arcus";
  const svg = (v: LogoVariant) => arcusLogo(s.name, s.accent, v);
  const site = publicSite(b);
  const tagline = site.content.services.slice(0, 2).map((x) => x.name).join(" & ") || b.trade;
  const pill = `Free quotes${site.content.insured ? " / fully insured" : ""}`;

  const wide = (v: LogoVariant, W: number) => {
    const p = place(svg(v), 0, 0, W);
    return page(W, Math.round(p.h), p.svg);
  };
  const files: { name: string; data: Buffer }[] = [];
  const add = async (name: string, data: string | Promise<Buffer>) => files.push({ name: `${slug}/${name}`, data: typeof data === "string" ? Buffer.from(data) : await data });

  await add(`svg/${slug}.svg`, svg("horizontal"));
  await add(`svg/${slug}-white.svg`, svg("white"));
  await add(`svg/${slug}-stacked.svg`, svg("stacked"));
  await add(`svg/${slug}-mark.svg`, svg("mark"));
  await add(`${slug}-logo.png`, png(wide("horizontal", 2400)));
  await add(`${slug}-logo-white.png`, png(wide("white", 2400)));
  // Profile picture: the mark at 72% on the dark square, so Facebook/Instagram's circle crop keeps it whole.
  await add(`${slug}-profile-1080.png`, png(page(1080, 1080, `<rect width="1080" height="1080" fill="${INK}"/>${place(svg("mark"), 151, 151, 778).svg}`)));
  // Stacked logo on white (Google Business Profile, documents).
  const st = place(svg("stacked"), 0, 0, 778);
  await add(`${slug}-square-white-1080.png`, png(page(1080, 1080, `<rect width="1080" height="1080" fill="#fff"/>${place(svg("stacked"), 151, (1080 - st.h) / 2, 778).svg}`)));
  await add(`${slug}-facebook-cover-1640x856.png`, png(banner(1640, 856, s, tagline, pill)));
  await add(`${slug}-linkedin-banner-1584x396.png`, png(banner(1584, 396, s, tagline, pill, "linkedin")));
  await add("README.txt", `${s.name} logo set

${slug}-profile-1080.png               Profile picture: Facebook, Instagram, Google (crops to a circle cleanly)
${slug}-square-white-1080.png          Square logo on white: Google Business Profile, documents
${slug}-facebook-cover-1640x856.png    Facebook cover: logo left, text right, centre left clear for the profile picture
${slug}-linkedin-banner-1584x396.png   LinkedIn / wide banner
${slug}-logo.png                       Logo, transparent background, 2400 px wide
${slug}-logo-white.png                 White logo for dark backgrounds, transparent
svg/                                   The same logos as SVG (any size: signs, printing, website)

Keystone colour: ${s.accent} (on dark: ${onDark(s.accent)}). Dark navy: ${INK}.
`);
  return { name: `${slug}-logo-set.zip`, zip: zip(files) };
}
