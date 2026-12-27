import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { AlertSettings, Business } from "@/db/schema";
import { emailSettings, postmarkConfigured, postmarkSend } from "./email";
import { phoneSettings } from "./sms";
import { sendTwilioSms, twilioConfigured } from "./twilio";
import { fitSegments, smsSafe, smsSegments } from "./sms-cost";
import { alertTextAllowed } from "./spam-guard";

/*
 * Instant alerts to the owner/team: a short text and an email for each new lead,
 * AI booking, voicemail, and message that needs a person. Sent from the business's
 * own Twilio number and email address. Alerts never block or break the main action.
 */

export type AlertKind = "newLead" | "booking" | "voicemail" | "needsReply" | "payment" | "marketing" | "quote";

export const ALERT_KINDS: [AlertKind, string][] = [
  ["newLead", "New lead (website form, chat, text, email, call)"],
  ["booking", "Site visit or call booked by the AI assistant"],
  ["voicemail", "Voicemail or missed call"],
  ["needsReply", "Customer message the AI isn't answering (paused, off or handed off)"],
  ["payment", "Invoice paid online by card"],
  ["marketing", "Marketing: a post ready to approve, or a poor review to follow up"],
  ["quote", "A quote drafted automatically, ready to check and approve"],
];

/** Settings with defaults: all alert types on; emails default to the business's owners. */
export async function alertSettings(b: Pick<Business, "alertSettings">) {
  const a: AlertSettings = b.alertSettings ?? {};
  let emails = a.emails;
  if (!emails) {
    const owners = await db.select({ email: schema.users.email }).from(schema.users).where(and(eq(schema.users.role, "owner"), eq(schema.users.active, true)));
    emails = owners.map((o) => o.email);
  }
  return {
    phones: a.phones ?? [],
    emails,
    newLead: a.newLead ?? true,
    booking: a.booking ?? true,
    voicemail: a.voicemail ?? true,
    needsReply: a.needsReply ?? true,
    payment: a.payment ?? true,
    marketing: a.marketing ?? true,
    quote: a.quote ?? true,
  };
}

const appUrl = () => process.env.APP_URL?.replace(/\/$/, "") ?? "";

/** Send one alert. `path` is a Nucleus page, e.g. /b/slug/leads/<id>. Never throws. */
export async function notify(b: Business, kind: AlertKind, msg: { title: string; detail?: string; path?: string }) {
  try {
    const s = await alertSettings(b);
    if (!s[kind]) return { sent: 0 };
    const link = msg.path && appUrl() ? `${appUrl()}${msg.path}` : "";
    const sends: Promise<unknown>[] = [];
    const from = phoneSettings(b).number;
    // Spam protection: at most GUARD.alertTextsPerHour alert texts an hour (the emails still go).
    if (s.phones.length && from && twilioConfigured() && (await alertTextAllowed(b))) {
      // Text alerts are billed per segment for every phone on the list, so they carry just the
      // title and the link (the email has the details) and never run past 2 segments.
      const head = smsSafe(`${b.name}: ${msg.title}`, { dropEmoji: true });
      const tail = link ? ` ${link}` : "";
      const text = smsSegments(head + tail).segments <= 2 ? head + tail : fitSegments(head, 1) + tail;
      for (const to of s.phones) sends.push(sendTwilioSms(from, to, text, { automated: true }));
    }
    const e = emailSettings(b);
    if (s.emails.length && e.fromAddress && postmarkConfigured()) {
      const text = [msg.title, msg.detail, link && `Open in Nucleus: ${link}`, "", `You get this because you're on the alert list for ${b.name} (Settings → Alerts in Nucleus).`].filter((x) => x !== undefined && x !== "").join("\n\n");
      for (const to of s.emails) sends.push(postmarkSend({ from: `"Nucleus · ${b.name.replace(/"/g, "")}" <${e.fromAddress}>`, to, subject: `${msg.title} · ${b.name}`, text }));
    }
    const results = await Promise.allSettled(sends);
    for (const r of results) if (r.status === "rejected") console.error("alert failed", kind, r.reason instanceof Error ? r.reason.message : r.reason);
    return { sent: results.filter((r) => r.status === "fulfilled").length };
  } catch (err) {
    console.error("alert error", kind, err);
    return { sent: 0 };
  }
}
