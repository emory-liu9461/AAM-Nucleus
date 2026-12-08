# Security audit (December 2026)

A pass over Nucleus (the app) and `site/` (the business websites) against an 18-point checklist. Each item says what was checked, what was changed, and anything left for the owner to do.

| # | Item | Status | Details |
|---|---|---|---|
| 1 | Hide API keys | ✅ | No keys in code or browser bundles. Only `NEXT_PUBLIC_CURRENCY` is public. Stripe keys, Facebook tokens and Google/Meta OAuth tokens saved in Nucleus are encrypted (AES-256-GCM, key from `AUTH_SECRET`). Twilio, Postmark, Anthropic and Meta secrets live only in Vercel environment variables. |
| 2 | Check env vars | ✅ | `.env*` is git-ignored; `.env.example` files hold placeholders only. Test-only `*_API_BASE` overrides (which could redirect Twilio/Stripe/Postmark/Meta traffic) now work only when `NUCLEUS_TEST_APIS=1`, so a stray variable on the live site can't leak credentials. |
| 3 | Secure admin routes | ✅ | Middleware requires a signed session for everything except the public pages (forms, quote/invoice/project links, webhooks, cron). Every server action and API route checks the session and role: Team, Settings and the Meta connection need owner permissions; invoices and quotes need manager or owner; quote sending needs "Can send quotes". Cron routes need `CRON_SECRET`. |
| 4 | Add authentication | ✅ | Email + password sign-in; sessions are signed (HMAC-SHA256), `HttpOnly`, `SameSite=Lax`, `Secure` in production, 30-day expiry, and revoked on password change ("sign out everywhere"). First-run setup needs the `OWNER_PASSWORD` setup code and only works while no users exist. |
| 5 | Own data only | ✅ | Every read/update/delete is filtered by the business the user can access (`requireBusiness`), and record IDs from forms are re-checked against that business. Customer links (`/q`, `/pay`, `/p`, calendar, social photos) use long random tokens. |
| 6 | Sanitize forms | ✅ | Inputs are validated server-side (types, formats, enums, ranges) and length-capped (new: 20,000-character cap on every Nucleus form field). Public lead/chat/visit endpoints cap sizes and use honeypots. |
| 7 | Protect against XSS | ✅ | React escapes all output; no `innerHTML` with user data (the one JSON-LD script escapes `<`). Social links are normalized to `https://` on known hosts. Generated SVG logos are path-only and now served with a locked-down CSP. Emails are sent as plain text. Plus the CSP below. |
| 8 | Add rate limiting | ✅ | New: sign-in (8 wrong passwords per account and 40 tries per IP per 15 min), first-run setup, the website visit counter (300/hour per IP), and card-payment starts (20/hour per invoice). Existing: quote forms (5 per 10 min per IP), chat (10 new chats/hour per IP, 40 turns per chat). Limiter keys are hashed (no emails/IPs stored). |
| 9 | Check CORS | ✅ | Only the public website endpoints allow cross-site calls, without cookies; lead and chat endpoints also enforce the business's allowed domains. Fixed an **open redirect**: an HTML form's `_redirect` now only goes to the business's own or allowed domains. |
| 10 | Security headers | ✅ | Both apps: Content-Security-Policy (scripts only from the app itself, plus Google tag / Meta Pixel on websites after consent), HSTS, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, clickjacking protection (`frame-ancestors`; the embeddable quote form stays frameable; websites can only be framed by Nucleus' preview). Nucleus also sends `X-Robots-Tag: noindex` and `Cross-Origin-Opener-Policy`. |
| 11 | Disable debug mode | ✅ | Production builds, no browser source maps, no `X-Powered-By`, no debug logging of secrets; errors shown to users are friendly messages without stack traces. |
| 12 | Update dependencies | ✅ | `npm audit` (production) is clean in both apps: Zod upgraded to 4.6.7; PostCSS forced to 8.5.34. Remaining: 4 moderate advisories in `drizzle-kit`'s bundled esbuild, a development-only migration tool that never runs on the live site. |
| 13 | Remove extras | ✅ | Test hooks gated (item 2). The demo seed (which creates demo logins) now refuses to run against a non-local database. Moved an internal README out of the public folder. |
| 14 | Check exposed files | ✅ | Only `public/` (logos, `embed.js`) and `site/public/` (logos, fonts) are served. No `.env`, source maps or backups are reachable. |
| 15 | Secure the database | ✅ | Queries are parameterized (Drizzle; no raw SQL strings). New: TLS is required for any non-local database. Database credentials exist only in Nucleus (the websites have none). |
| 16 | Hash passwords | ✅ | scrypt with a random salt per password, constant-time comparison, and a dummy hash for unknown emails (no account-existence timing leak). Minimum length enforced. |
| 17 | Scan Git for secrets | ✅ | Full history scanned for Stripe, Twilio, Postmark, Anthropic, Meta, AWS keys, private keys and database URLs with passwords: only the local development placeholder (`nucleus:nucleus@localhost`) was found. |
| 18 | Full security audit | ✅ | This document, plus automated checks (headers, CSP on every main page, sign-in lockout, open redirect, visit-counter cap) and the existing feature tests re-run. |

## Owner checklist (things only you can do)

1. **Rotate the Neon database password** if you haven't since it appeared in a screenshot, then update `DATABASE_URL` in Vercel.
2. **`AUTH_SECRET`**: use a long random value (at least 32 characters, e.g. `openssl rand -hex 32`). Changing it signs everyone out and requires re-entering saved Stripe/Facebook keys.
3. **Demo accounts**: if you ever seeded demo data into the live database, delete `owner@example.com`, `manager@example.com` and `staff@example.com` in Team.
4. **Two-factor authentication** on GitHub, Vercel, Neon, Stripe, Twilio, Postmark, Meta and Google accounts.
5. **Least privilege**: give staff the Staff role, and "Can send quotes" only to the people who send quotes.
6. **Set `CRON_SECRET`, `META_APP_SECRET`, `META_VERIFY_TOKEN`, `POSTMARK_INBOUND_TOKEN`** to long random values in Vercel. Never set `NUCLEUS_TEST_APIS` on the live site.
7. Re-run `npm audit` every month or so, and update dependencies when it reports problems.
