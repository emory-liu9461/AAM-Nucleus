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

type Spec = { name: string; accent: string };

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

function banner(W: number, H: number, s: Spec, tagline: string, pill: string) {
  const white = arcusLogo(s.name, s.accent, "white");
  const logoW = Math.min(W * (H / W > 0.4 ? 0.5 : 0.36), H * 2.6);
  const logo = place(white, 0, 0, logoW);
  const wideBanner = H / W < 0.4; // e.g. LinkedIn: short, so the text needs to be relatively bigger
  const tagSize = H * (wideBanner ? 0.075 : 0.05);
  const tag = text("600", caps(tagline), tagSize, 0.12);
  const pillSize = H * (wideBanner ? 0.05 : 0.032);
  const pl = text("700", caps(pill), pillSize, 0.1);
  const padX = pillSize * 1.1, padY = pillSize * 0.62;
  const pillW = pl.width + padX * 2, pillH = pillSize + padY * 2;
  const gap = H * (wideBanner ? 0.06 : 0.05);
  const total = logo.h + gap + tagSize + gap + pillH;
  let y = (H - total) / 2;
  const body: string[] = [
    `<defs><radialGradient id="a" cx="0.85" cy="1.1" r="0.75"><stop offset="0" stop-color="${s.accent}" stop-opacity="0.45"/><stop offset="1" stop-color="${s.accent}" stop-opacity="0"/></radialGradient>`,
    `<radialGradient id="b" cx="0" cy="0" r="0.7"><stop offset="0" stop-color="#2a3f55"/><stop offset="1" stop-color="#2a3f55" stop-opacity="0"/></radialGradient></defs>`,
    `<rect width="${W}" height="${H}" fill="${INK}"/><rect width="${W}" height="${H}" fill="url(#b)"/><rect width="${W}" height="${H}" fill="url(#a)"/>`,
    `<path d="M${W * 0.62} ${H * 1.02} A${W * 0.2} ${W * 0.2} 0 0 1 ${W * 1.02} ${H * 1.02}" fill="none" stroke="#fff" stroke-opacity="0.07" stroke-width="${W * 0.04}"/>`,
    `<rect y="${H - H * 0.022}" width="${W}" height="${H * 0.022}" fill="${s.accent}"/>`,
  ];
  body.push(place(white, (W - logoW) / 2, y, logoW).svg);
  y += logo.h + gap;
  body.push(`<g transform="translate(${((W - tag.width) / 2).toFixed(1)} ${(y + tagSize * 0.78).toFixed(1)})" fill="#fff" fill-opacity="0.88">${tag.svg}</g>`);
  y += tagSize + gap;
  body.push(`<rect x="${((W - pillW) / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${pillW.toFixed(1)}" height="${pillH.toFixed(1)}" rx="${(pillH / 2).toFixed(1)}" fill="${s.accent}"/>`);
  body.push(`<g transform="translate(${((W - pl.width) / 2).toFixed(1)} ${(y + padY + pillSize * 0.78).toFixed(1)})" fill="#fff">${pl.svg}</g>`);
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
  await add(`${slug}-linkedin-banner-1584x396.png`, png(banner(1584, 396, s, tagline, pill)));
  await add("README.txt", `${s.name} logo set

${slug}-profile-1080.png               Profile picture: Facebook, Instagram, Google (crops to a circle cleanly)
${slug}-square-white-1080.png          Square logo on white: Google Business Profile, documents
${slug}-facebook-cover-1640x856.png    Facebook cover / banner photo (key content centred for phones)
${slug}-linkedin-banner-1584x396.png   LinkedIn / wide banner
${slug}-logo.png                       Logo, transparent background, 2400 px wide
${slug}-logo-white.png                 White logo for dark backgrounds, transparent
svg/                                   The same logos as SVG (any size: signs, printing, website)

Keystone colour: ${s.accent} (on dark: ${onDark(s.accent)}). Dark navy: ${INK}.
`);
  return { name: `${slug}-logo-set.zip`, zip: zip(files) };
}
