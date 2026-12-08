import type { NextConfig } from "next";

const dev = process.env.NODE_ENV !== "production";

/*
 * Security headers. The Content-Security-Policy allows only this app's own scripts (Next.js needs inline
 * bootstrap scripts), images from anywhere over HTTPS, and form posts/redirects to this app plus Stripe
 * Checkout and the Google/Facebook sign-in pages used to connect accounts.
 */
const csp = (frameAncestors: string) =>
  [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "media-src 'self' blob:",
    "frame-src 'self' https:", // the website preview on the Social tab
    "form-action 'self' https://checkout.stripe.com https://accounts.google.com https://www.facebook.com",
    "base-uri 'self'",
    "object-src 'none'",
    `frame-ancestors ${frameAncestors}`,
  ].join("; ");

const common = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), usb=(), payment=(), browsing-topics=()" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" }, // the app is private: keep it out of search engines
];

const nextConfig: NextConfig = {
  poweredByHeader: false, // don't advertise the framework
  productionBrowserSourceMaps: false, // never ship readable source to browsers
  // The Website tab is now Social; keep old bookmarks working.
  async redirects() {
    return [{ source: "/b/:slug/website/:path*", destination: "/b/:slug/social/:path*", permanent: false }];
  },
  async headers() {
    return [
      // The app itself can't be framed by other sites (prevents clickjacking)...
      {
        source: "/((?!f/).*)",
        headers: [...common, { key: "Content-Security-Policy", value: csp("'self'") }, { key: "X-Frame-Options", value: "SAMEORIGIN" }, { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" }],
      },
      // ...but the quote form is meant to be embedded on your websites.
      { source: "/f/:path*", headers: [...common, { key: "Content-Security-Policy", value: csp("*") }] },
      { source: "/embed.js", headers: [{ key: "Cache-Control", value: "public, max-age=3600" }, { key: "Access-Control-Allow-Origin", value: "*" }] },
    ];
  },
};

export default nextConfig;
