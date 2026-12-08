import type { NextConfig } from "next";

let nucleusOrigin = "";
try {
  nucleusOrigin = process.env.NUCLEUS_URL ? new URL(process.env.NUCLEUS_URL).origin : "";
} catch {}
const dev = process.env.NODE_ENV !== "production";

/*
 * Security headers. Scripts: this site, plus Google tag and Meta Pixel (which only load after cookie
 * consent). Data goes only to Nucleus (forms, chat, visit counter) and those analytics services.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""} https://www.googletagmanager.com https://*.google-analytics.com https://connect.facebook.net`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https:${nucleusOrigin ? ` ${nucleusOrigin}` : ""}`,
  "font-src 'self' data:",
  `connect-src 'self'${nucleusOrigin ? ` ${nucleusOrigin}` : ""} https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com https://*.doubleclick.net https://www.google.com https://www.facebook.com https://connect.facebook.net`,
  "frame-src https://www.googletagmanager.com https://td.doubleclick.net https://www.facebook.com",
  `form-action 'self'${nucleusOrigin ? ` ${nucleusOrigin}` : ""}`,
  "base-uri 'self'",
  "object-src 'none'",
  // Only this site and your Nucleus portal (for the live preview) may show it in a frame.
  `frame-ancestors 'self'${nucleusOrigin ? ` ${nucleusOrigin}` : ""}`,
].join("; ");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), usb=(), payment=(), browsing-topics=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
