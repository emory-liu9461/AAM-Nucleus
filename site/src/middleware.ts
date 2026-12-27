import { NextResponse, type NextRequest } from "next/server";

/*
 * Multi-site routing: every request is rewritten to /s/<site-key>/<path>, where
 * the key comes from the domain. One deployment serves every business's website.
 *
 * Preview addresses (localhost, *.vercel.app) have no business domain, so each business
 * lives under its own path: aam-nucleus-site.vercel.app/arcuscleaning/quote. The first path
 * segment is the business's website path (set in Nucleus, else its slug). The bare address
 * shows DEFAULT_SITE. Old ?site=<slug> links redirect to the path form.
 */
const PREVIEW_HOST = /(^localhost$)|(^127\.0\.0\.1$)|(\.vercel\.app$)/;
/** Page names at the top of a site, so they're never read as a business path. */
const PAGES = new Set(["about", "accessibility", "areas", "cookies", "logo", "privacy", "projects", "quote", "reviews", "services", "terms", "thank-you", "robots.txt", "sitemap.xml", "s", "not-configured"]);
const PATH = /^[a-z0-9-]{1,64}$/;

export function middleware(req: NextRequest) {
  const url = req.nextUrl;
  const host = (req.headers.get("host") ?? "").toLowerCase().replace(/:\d+$/, "").replace(/^www\./, "");
  let key = host;
  let rest = url.pathname;

  if (PREVIEW_HOST.test(host)) {
    const asked = url.searchParams.get("site");
    if (asked && PATH.test(asked)) {
      const to = url.clone();
      to.searchParams.delete("site");
      to.pathname = `/${asked}${url.pathname === "/" ? "" : url.pathname}`;
      return NextResponse.redirect(to, 308);
    }
    const [, first = "", ...more] = url.pathname.split("/");
    if (first && PATH.test(first) && !PAGES.has(first)) {
      key = `path~${first}`;
      rest = `/${more.join("/")}`;
    } else if (process.env.DEFAULT_SITE) {
      key = `slug~${process.env.DEFAULT_SITE}`;
    } else {
      url.pathname = "/not-configured";
      return NextResponse.rewrite(url);
    }
  }

  const rewritten = url.clone();
  rewritten.pathname = `/s/${encodeURIComponent(key)}${rest === "/" ? "" : rest}`;
  return NextResponse.rewrite(rewritten);
}

export const config = {
  // Everything except Next internals, the setup page and static files (but keep sitemap.xml / robots.txt).
  matcher: ["/((?!_next/|media/|not-configured|favicon\\.ico|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|css|js|woff2?)$).*)"],
};
