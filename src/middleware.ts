import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/auth";

// Fast gate: rejects requests without a validly signed, unexpired session cookie.
// Pages and actions then re-check the user is still active (src/lib/session.ts).
// Public paths: /login, the website quote form (/f/...), customer project pages (/p/<token>), invoice payment pages (/pay/<token>), quotes (/q/<token>), work provider pages (/w/<token>), walkthrough time pickers (/v/<token>), request confirmations (/confirm/<token>), Stripe webhooks (signature-checked), the public lead/chat API, embed.js,
// Twilio webhooks (/api/twilio/..., which check Twilio's request signature instead) and the
// Postmark inbound email webhook (/api/email/inbound/<secret>).
export async function middleware(req: NextRequest) {
  if (await verifySession(req.cookies.get(SESSION_COOKIE)?.value)) {
    // "View as" previews are read-only: nothing can be saved, sent or deleted as the person being previewed.
    // Only /view-as itself (to switch or exit) is allowed through.
    if (req.cookies.get("nucleus_view_as") && req.method !== "GET" && req.method !== "HEAD" && !req.nextUrl.pathname.startsWith("/view-as")) {
      return new NextResponse("You're viewing as someone else, so nothing can be changed. Exit the preview to make changes.", { status: 403 });
    }
    // The app layout reads this to keep field crew inside the field app.
    const headers = new Headers(req.headers);
    headers.set("x-nucleus-path", req.nextUrl.pathname);
    return NextResponse.next({ request: { headers } });
  }
  const url = req.nextUrl.clone();
  // Come back to the page asked for after signing in (an alert link, say). Pages only, never an action.
  const back = req.method === "GET" && req.nextUrl.pathname !== "/" ? req.nextUrl.pathname + req.nextUrl.search : "";
  url.pathname = "/login";
  url.search = back ? `?next=${encodeURIComponent(back)}` : "";
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!login|f/|r/|p/|q/|co/|w/|v/|confirm/|pay/|api/stripe/webhook/|api/public/|api/twilio/|api/email/inbound/|api/cron/|api/meta/webhook|embed\\.js|brand/|icon\\.svg|_next/static|_next/image|favicon.ico).*)"],
};
