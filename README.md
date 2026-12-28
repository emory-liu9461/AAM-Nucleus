# Nucleus

A web app for running several construction businesses from one place: a combined owner dashboard, plus a CRM, jobs, invoicing/payments and scheduling for each business.

## What's here (Phase 1)

| Area | What it does |
|---|---|
| **All businesses dashboard** (`/`) | Combined KPIs across every active business: cash collected, sales won, pipeline, close rate, A/R and overdue, active jobs, gross margin. Also a 12-month revenue chart stacked by business, a per-business comparison table, leads by source, and the next 7 days of appointments. Date range picker. |
| **Business dashboard** (`/b/:slug`) | The same view filtered to one business. |
| **Marketing** (on both dashboards) | Website visits and page views, where visitors come from, leads from the website and the visit-to-lead rate, phone calls (answered, missed, voicemail, answer rate), texts (received, AI replies, missed-call texts), emails, bookings made by the AI, and how new leads reached you. |
| **Leads** | Pipeline stages (New → Contacted → Site visit → Estimate sent → Won/Lost), stage totals, quick lead capture. Marking a lead **Won** creates its job automatically. |
| **Contacts** | Search, plus jobs count and lifetime value per customer. |
| **Jobs** | Status, contract value, estimated vs. actual cost, margin, billed vs. paid. |
| **Invoices** | A/R aging buckets, invoices per job (deposits, progress payments, final), record payments (card/ACH/check/cash/financing), void. |
| **Schedule** | Weekly calendar of site visits and crew work, linked to jobs. |
| **Add business** | `/businesses/new`. Each business gets its own data, which rolls into the combined dashboard. You can archive a business to hide it without losing its data. |
| **Team** (`/team`) | Individual logins (email + password) with roles, per-business access, password resets and deactivation. |
| **Account** (`/account`) | Change your own name and password. |
| **Social** (`/b/:slug/social`, formerly Website) | The business's website (live link, content, AI chat), **social media and review sites** (Google Business Profile, Facebook, Instagram, TikTok, YouTube, LinkedIn, X, Nextdoor, Pinterest, Houzz, HomeStars, Yelp, Angi) with a profile link, a tracked quote link, and 30-day visits and leads for each, plus ways to connect another website (embed code, hosted form link, lead API). |

## Website lead capture

Each business has a public **form key**. You have three ways to connect a website:

Every form asks **when they'd like the work to start** (As soon as possible / Within a month / 1–3 months / 3+ months / Just getting prices) plus an optional **ideal start date**; both show on the lead and in Messages, and "As soon as possible" is flagged Urgent.

1. **Embed:** `<script src="https://APP/embed.js" data-key="KEY" async></script>` adds a branded, self-resizing quote form (an iframe). It remembers the visitor's landing-page ad/UTM tags for the rest of their visit.
2. **Hosted link:** `https://APP/f/KEY`, for Google Business Profile, social bios, texts and emails. Add `?utm_source=...` to track each one.
3. **API:** `POST https://APP/api/public/leads/KEY`, JSON or a normal form post. Field names are flexible (`name`/`first_name`, `email`, `phone`, `service`, `message`, `budget`, `utm_*`). Include `_redirect` to send HTML-form visitors back to your own thank-you page.

Protection: an optional allowed-domains list, a hidden honeypot field, 5 submissions per visitor per 10 minutes, and a pause switch. If spam gets through, you can regenerate the key. A repeat customer, matched by email or phone, is attached to their existing contact.

Set `APP_URL` (e.g. `https://app.yourcompany.com`) so the snippets show your own domain rather than whichever address you opened the app from.

## Public websites (`site/`)

A separate app in `site/` is the **website template** for every business: one deployment serves each business on its own domain, with content edited in Nucleus (business → Website → Edit website content). See [`site/README.md`](site/README.md).

## AI website assistant

A chat on each business's website (business → **Website** → **AI assistant**). It:
- answers questions using that business's website content plus notes the owner adds
- offers real open times from the Nucleus **Schedule**, inside the booking hours. Defaults are Mon–Fri 9am–5pm, 30-minute visits, at least 12 hours' notice, up to 14 days ahead. It never offers or books a time that's already taken; bookings are serialized per business with a database lock.
- books **site visits** (or optional phone calls) and saves the customer as a lead, with the ad/UTM source and the chat transcript
- hands off to the team (saved as a lead marked "Needs follow-up") when the customer asks for a person, has an emergency, or asks something it can't answer
- doesn't quote prices or make up facts

How it's built: Claude (`claude-opus-5-5`, low effort, with server-side refusal fallbacks) on the Messages API with three strict tools (`get_available_times`, `book_appointment`, `handoff_to_team`), run in `src/lib/assistant.ts`. Each chat turn is one short serverless request (`POST /api/public/chat/{formKey}`). The full API conversation is stored append-only in `chat_conversations`, and the stable part of the system prompt is prompt-cached. Limits: 1,000 characters per message, 40 messages per chat, 10 new chats per visitor per hour.

Requires `ANTHROPIC_API_KEY` in the Nucleus project's environment variables.

## Inbox: phone calls, texts and email

Each business gets an **Inbox** tab:
- **Messages:** texts and emails in one list, with AI replies and staff replies. A staff reply pauses the AI for that conversation, and you can hand it back. "STOP" opt-outs are respected.
- **Calls:** answered, missed and voicemail calls, with voicemails playable in Nucleus.
- **Settings** (owner only): Twilio number, phones to ring, voicemail, missed-call text-back, AI text replies, email addresses, AI email replies, signature, and step-by-step setup with the exact webhook addresses.

How it works:
- **Calls (Twilio):** `POST /api/twilio/voice` rings every forwarding phone at once, after announcing which business the call is for. If nobody answers, `/voice/after` takes a voicemail and sends a missed-call text that the AI follows up.
- **Texts (Twilio):** `POST /api/twilio/sms` replies to Twilio immediately, then the AI (the same assistant as the website chat, in a short SMS style) replies in the background and can book site visits.
- **Email (Postmark):** `POST /api/email/inbound/{POSTMARK_INBOUND_TOKEN}`. The AI replies in the same thread (In-Reply-To), and never answers newsletters, auto-replies, bounces or itself.
- Every Twilio request is verified with Twilio's signature (needs `APP_URL` to match the address set in Twilio). Postmark is verified by the secret in the URL. One AI reply runs at a time per conversation.

Env: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `POSTMARK_SERVER_TOKEN`, `POSTMARK_INBOUND_TOKEN`, `APP_URL`, `ANTHROPIC_API_KEY`. US texting also needs A2P 10DLC registration in Twilio.

## Branding: Arcus

The businesses are branded as **Arcus** (parent brand) plus a trade: Arcus Construction, Painting, Cleaning, Roofing, Renovations, Concrete and Landscaping. The logo files and brand guide are in `public/brand/arcus/` (also copied to `site/public/brand/arcus/`): horizontal, white-on-dark, stacked and square icon versions of each. The mark is a stone arch whose keystone takes each trade's colour.

- A business named "Arcus …" automatically gets a logo drawn from its name (the arch, ARCUS, and the rest of the name underneath, e.g. MAINTENANCE SUITE), in the trade's colour or the brand colour, in every version (horizontal, white, stacked, square icon). Renaming the business in Settings renames the logo. Generated by `src/lib/arcus-logo.ts` (kept in sync with `site/src/lib/arcus-logo.ts`), served at `/api/public/logo/<slug>/<variant>` in Nucleus and `/logo/<variant>` on each website. A ready-made trade logo can still be picked by hand. To pick one by hand, use Social → Edit website content → Logo. Choosing a trade logo also sets the business's brand color.
- The website shows the logo in the header and footer, uses the square icon as the browser tab icon, and includes the logo in Google's business data.
- Cleaning and Landscaping have their own website presets (services, headline, wording).

## Launch essentials

- **Alerts** (Settings → Alerts): an instant text and email for each new lead, AI booking, voicemail or missed call, and message the AI isn't answering. Sent from the business's Twilio number and email; at most one "needs a reply" alert per conversation every 30 minutes. Emails default to the owner logins. Includes a **Send test alert** button.
- **Review requests** (Settings → Review requests): when a job is marked Completed, the customer gets the review link (Google, HomeStars…) by text and email through a tracked link (`/r/<token>`). Customers who don't open it get one reminder after N days (daily job). Each completed job shows whether the link was opened, with **Ask for a review** / **Send again**.
- **Consent (CASL)**: every website form says the customer will be contacted about their request, and has an optional "send me offers and tips" box. Ticking it records `contacts.marketing_consent_at`.
- **Project photos** (Social → Project photos): uploads are resized in the browser (max 1600px JPEG) and stored in Postgres, then served at `/api/public/photos/<id>` with long-lived caching. The website has an **Our work** page that's always in the menu and footer: photos filtered by service, tap to see full size (with a friendly "photos are on the way" page, reviews and a quote button before any are added). The home page shows Recent projects with a "See all our work" button (in the Modern theme as a row that rotates every 5 seconds, with ‹ › buttons; it stops once the visitor takes over, and never moves for visitors who prefer reduced motion). Tapping any photo anywhere on the site opens a full-size viewer with ‹ › buttons, arrow keys and swipe, and photos also appear on the matching service and city pages.
- **Canadian money**: amounts show in CAD by default (`CURRENCY=USD` to switch). Settings → Sales tax (provincial presets) adds GST/HST/PST to new invoices, which store the subtotal, tax and tax label. Payment methods use Canadian names (e-Transfer, cheque).

Daily jobs: `/api/cron/daily` (Vercel Cron, `CRON_SECRET`) syncs social stats and sends review reminders.

## Messages (all conversations)

**Messages** in the sidebar (with an unread count): every text, WhatsApp message, email, website chatbot conversation, website quote form and call, across all the businesses a person can see. Unread first, then read; filter by Unread/Read, Leads/Customers (a customer has a job or a won lead), method (text, email, chatbot, calls) and business, and sort newest or oldest first. Click any item to see the whole conversation and reply (texts and emails), read the chatbot transcript, or play a voicemail.

**Not replied / Replied** (shared by the team): an item stays under Not replied, and in the sidebar count, until someone replies. A reply is any text, WhatsApp or email to that person from Nucleus, a call placed with **Call from Nucleus** that connects, or an AI reply, except when the AI handed off or promised that a person will follow up ("someone will call you shortly"; flagged "AI promised a call back"). Website forms are also replied once the lead moves past New; missed calls and chatbot hand-offs once someone contacts them. **Mark as replied** covers replies made outside Nucleus (e.g. from your cell); **Mark as not replied** puts it back. Items older than 30 days count as replied. The Leads tab's Open view is split into **Open · not replied yet** and **Open · replied** by the same rules.

**Call from Nucleus** (on leads and profiles): Twilio rings your phone first (from the business's ring list, Inbox → Settings), then connects you to the customer from the business number; the call is logged (Inbox → Calls, "Outgoing") and counts as a reply. Twilio reports back to `/api/twilio/voice/bridge` and `/bridge-done`.

## WhatsApp

Customers can message a business on WhatsApp through Twilio. Once Twilio approves the WhatsApp sender (Console → Messaging → Senders → WhatsApp senders, using a Meta Business account), turn it on in **Inbox → Settings → WhatsApp** (and enter its number if it isn't the business's Twilio number), and set the sender's incoming-message webhook to the same `/api/twilio/sms` address as texts. WhatsApp conversations appear in the Inbox (WhatsApp filter), Messages and profiles; the AI assistant replies if AI replies to texts are on, and the team can reply. WhatsApp only allows free-form replies within 24 hours of the customer's last message.

## Day-to-day flow

- **Today** (top of the dashboard): everything that needs you, grouped (reply, approve, schedule, money, sell, watch), each with a one-tap action. Alerts link to phone-friendly approve pages (`/b/<slug>/go/quote|job|post/<id>`).
- **Accepted quotes** become ready jobs: preferred dates copied, the usual crew booked, the plan fitted to the quote and the deposit invoiced (Settings → Quotes, `autoDeposit`, on by default).
- **Schedule drag and drop**: drag a booking to another day. Job work moves the whole plan; if the customer had the old dates, the job asks you to send the new ones.
- **⌘K / Ctrl+K / "/"** (or Search in the sidebar): find customers, jobs, leads, quotes and invoices, or jump to common pages.
- **Bulk**: tick leads to send each a follow-up or change their stage; tick prospects to set a status.
- **Inbox**: saved replies (Inbox settings) and an AI-suggested reply (needs the AI key).
- **Prospects → Call mode**: one prospect at a time, tap to dial, one-tap outcomes.
- **Morning brief** (Settings → Alerts): from 6 a.m. local time, an email (and optionally a one-line text) to the alert list with today's bookings and crew, what's waiting, overdue money and weather warnings. Sent on the first `/api/cron/social` run after 6 a.m., or by the daily run at 10:17 Toronto time.
- **Weather check** (daily run): outdoor jobs working in the next 3 days get the Open-Meteo forecast for their address; rain (60%+ and 2 mm+), cold (under 0°C, or 10°C for exterior painting/staining) or wind (45 km/h+) puts a warning on the job, on Today and in an alert. Free, no key.
- **Filler posts** (Social → Connections → Buffer and the weekly post planner, "Not enough job photos?"): when the week has fewer finished jobs with photos than posts planned, the Claude planner fills the gap with tips, seasonal checklists, questions answered, myth vs fact and shared reviews (quoted word for word; checked against reviews customers agreed to share), as text or a simple 1080×1350 image Nucleus draws in the business colour with its name and phone. They wait for approval, then go to the Buffer queue (text-only posts skip Instagram).
- **Crew voice notes** (field job page): dictate with the phone's speech-to-text; the note is saved on the job (office sees it under "Notes from the job") and the AI drafts a customer update the crew checks before sending.

## Lead and customer profiles

Click a name in Contacts (or **Profile** in Messages, **Full profile** on a lead, the customer's name in Jobs) to open their profile: contact details, Lead or Customer, opt-outs and consent, totals (spent, owing, jobs, lifetime value, open inquiries; money is hidden from staff logins), current inquiries, jobs with links to the customer's project page, invoices with pay links, upcoming visits and crew, editable details and team-only notes, and one **conversation history**: every text, email, chatbot conversation, call (with voicemail), automatic workflow message, inquiry, job and payment, newest first.

## Staff and crew scheduling

**Staff** tab (each business): the crew directory, a weekly crew scheduler, and calendar invites.

- **Crew members** don't need a Nucleus login: name, usual role (Painter, Driver, Crew lead…), mobile, email, colour and notes. Owners and managers add and edit them; everyone can see contact details and assign work.
- **Assign work:** pick a job (or none), first and last day (same hours each day), and up to six crew, each with their **role on that job** (e.g. Oshawa repaint: one Driver, two Painters). A blank role uses the person's usual title. The Schedule tab uses the same form.
- **Calendar invites:** everyone with an email gets an invite (.ics) from the business email: Gmail and Outlook add it to their calendar, with the address, customer phone, notes, their role and who else is on the job. Changing the time, details or their role sends an update; removing them or deleting the work sends a cancellation. Invite status shows per person. Needs Postmark (same as the Inbox).
- **Personal calendar feed:** each person has a private link (`/api/public/calendar/<token>.ics`) to subscribe to once in Google Calendar, Outlook or Apple Calendar, so all their work appears and stays up to date. Copy it, use the Add to Google/Outlook buttons, or email it to them; **Make a new link** retires the old one.
- **Jobs and the schedule are linked:** each job on the Jobs tab shows its scheduled visits and crew (with roles and invite status) and has its own **Assign work** form with the job already picked. A job's start and end dates follow its schedule, and a Scheduled job becomes In progress once its first scheduled work starts (checked when you open the business, and by the daily job).
- Times use the business time zone (Settings for the AI assistant's booking hours). Calendar replies ("Accepted: …") from crew are kept out of the Inbox.

## Invoices and payments

**Record payment** on an invoice: amount, how it was paid (**Interac e-Transfer, Cash, Cheque, Card, Bank transfer (EFT), Financing or Other**), the date received and a reference or note (cheque number, e-Transfer code). Overpaying or a future date is refused; Other needs a note. Each invoice lists its payments (amount, method, date, who recorded it), with **Remove** to undo a mistake (card payments taken online are refunded in Stripe instead). The invoice moves between Sent, Partial and Paid on its own.

- **Money in this month by method** at the top of Invoices, to match against bank deposits and the cash you were handed.
- **Cash and cheques to confirm:** when someone other than an owner records cash or a cheque, it waits until an owner clicks **Confirm received**. Owners' own entries and online card payments count as confirmed.
- **Payment instructions on invoices** (Settings → Payments): e-Transfer email and note, cheques payable to and mailing address, a cash note, and any other terms. The customer's invoice page (`/pay/<token>`) shows each one with the balance and invoice number to quote, lists payments received, and can be printed or saved as a PDF. The invoice text/email names the ways to pay.

## Quotes

On a lead (owners and managers), **+ New quote** opens the quote builder: **labour** (work, workers, hours each, cost per worker-hour), **materials** (item, units needed, unit, cost per unit; the materials price list in **Settings → Quotes** fills in the unit and cost as you type) and **other costs**. **Profit** is a % margin (share of the price) or a $ amount; an optional **discount** (% or $) comes off the price; the **Tax: on/off** button adds the business's sales tax. Totals (cost, profit with margin and markup, price, discount, tax, total incl. tax) update live and are recomputed on the server.

- **Payment schedule.** Every quote has one: each payment's name, its share of the total (incl. tax), when it's due and the amount, with the last payment as the balance (whatever is left), so it always adds up. One-tap presets: 30% deposit and balance when done, 50/50, deposit + progress payment + balance (30/40/30), or full payment when done. You can also edit the percentages and due times, add up to 6 payments and write a note for the customer. The customer's quote (page, PDF and external version) shows the schedule and the ways to pay from Settings → Payments (card, e-Transfer, cheque, cash). After they accept, they see their first payment. The default for new quotes is in Settings → Quotes.
- **Bill each payment.** On an accepted quote, **Payments** lists the schedule with "Create invoice" for each payment: an invoice on the job for that share of the price, plus tax, due on receipt. Once billed, it shows the invoice number and status.
- **Hour breakdown.** Each labour line has a type: work on site, set-up, prep / load up, material pickup, clean-up or other. The builder's summary and the internal quote show the hours by type, plus travel, and the total worker-hours. The crew plan's work hours count only the on-site types (work, set-up, clean-up, other); prep, pickups and travel are booked around them.
- **Hours on the internal quote.** The internal view lists every paid hour the price is based on, in one table: direct (on site) lines and indirect lines (prep / load up, material pickups, and the driving time from the travel), each with workers × hours, worker-hours, rate and cost, a subtotal for each, and the total paid hours and labour cost. Under it: the share of paid hours that are indirect and the labour cost per on-site hour with indirect included. If the quote has no prep, pickup (with materials) or travel, it lists that paid time as "not in the price" with an estimate (30 min of prep a person a day, an hour's pickup, the usual drive each day) and what it would cost, since the crew plan books it anyway. The travel table shows the vehicle and fuel; the driving time is in the hours.
- **Travel.** "+ Add travel" adds round trips, workers each trip, minutes and km each way, vehicle $ per km (not counting fuel), cost per worker-hour, and fuel use and price. It starts at one trip a day for the on-site hours, with your settings from **Settings → Quotes** (defaults $0.35/km, 13 L/100 km, $1.55/L, 30-minute drive). The cost is three parts, shown line by line in the builder: driving time as labour (trips × 2 × minutes × workers × rate), the vehicle (km × $/km) and fuel (km × L/100 km × $/L). The internal quote has a Travel table with a Fuel row; the customer's quote doesn't show hours, km or travel. Job costing counts the travel time as labour and the vehicle and fuel as other.
- **Distance from the address.** Set your **starting location** (shop or yard) in Settings → Quotes. The travel box has the job address, filled in from the customer (the public quote request form now asks for the project address and town). "📍 Calculate distance" (and "+ Add travel", when both addresses are known) works out the km and driving minutes each way, rounded to 5 minutes, and saves the address with the quote; if the customer had no address, it's saved on them too. The lookup uses OpenStreetMap: Nominatim to find the address and the public OSRM router for the drive (free, no key). If the router doesn't answer, it estimates from the straight-line distance × 1.3 at 60 km/h and says so. Only the two addresses are sent to the map service. You can always type the km and minutes yourself.
- **Drive time from the km.** Typing the km by hand fills in the minutes each way at an average 50 km/h, in 5-minute steps (unless you typed the minutes yourself; then the suggestion shows with a "Use" button).

Flow: **Draft → Approved** (an owner or manager approves; editing an approved quote sends it back for approval) **→ Sent** (text/email the customer the link, or copy it and mark it sent; the lead moves to Estimate sent) **→ Accepted/Declined**. The customer's page (`/q/<token>`) shows what's included, materials, discount, tax and the total, never costs or margins, with **Accept** (the lead is Won and the job is created with the quote's price and cost) or **Decline** (with an optional reason). The team is alerted either way. Each quote has three tabs: **Edit**, **Internal version** (job costing: every labour line, material and expense with costs, total cost, profit, margin and markup, then the customer's price; marked do-not-send) and **External version** (the scope of work, materials included, price, discount, tax and total, the same as the customer's page). Both print or save as PDF (`/print/quote/<id>?v=internal|external`, sign-in required). The lead shows its quotes, the customer profile highlights the latest one, and the Leads tab shows **potential revenue, estimated cost and potential profit** for open leads (from their latest quote, else the lead's estimated value) and quotes waiting to be approved or out with customers.

**A scope is required.** A quote can't be approved, sent or marked sent until its **What's included** (scope of work) is filled in and saved. A draft with no scope starts with a **suggested scope**: the quote's specific labour lines, or, when the labour is just a broad category like "Labour", the scope steps from the business's checklist (for painting: prep, ceilings, walls first and second coat, trim). Check it, make it specific to the job and save. Broad categories ("Labour", "Work", "Painting", "Labour hours"…) never become checklist tasks.

**Who can send quotes:** only people with **Can send quotes to customers** ticked in **Team** (owners have it by default; staff never do). Everyone else can build and approve quotes but sees no Send button or customer link, just who can send. Sending asks first ("Send quote Q-1001 for $1,940.12 to Ola Newform?"), the customer's link only works once a quote is sent, and Nucleus won't let you remove the last person who can send.

### Closing out a job the customer cancelled
When a customer cancels part way (after accepting the quote, after the schedule is set or confirmed, or during the work), **🛑 Customer cancelled? Close out this job** at the very bottom of the job page (owners and managers; it's rarely needed) closes it out. Once a job is closed out, its close-out card moves to the top of the page. It shows where the job is, the contract, what's been collected, what's billed but unpaid and what isn't billed yet, and states: *any amounts collected to date are treated as earned and are not refunded; any remaining unsettled balance has to be agreed with the customer.* Ticking that is required.

Closing out:
- cancels the crew's bookings still to come (with calendar cancellations) and keeps past ones for job costing;
- can void the unpaid bills (on by default), since the balance is settled by agreement instead;
- settles the balance now (nothing more owed, or an agreed amount billed on a new invoice, due on receipt) or leaves it **to be agreed**;
- can text or email the customer that the project is closed, with what was kept and the balance;
- marks the job Cancelled, with a close-out record (who, when, why, the phase, the money) and a note in the team chat.

A job with a balance still to agree is flagged on the Jobs list ("balance to agree") and its page has **Record the agreed balance** (0 if nothing more is owed; any amount is billed). A closed-out job isn't treated as a lost job by the accepted-quote check; if the customer accepts a new quote on the same request later, that quote gets a new job of its own.

### Materials: set while quoting, kept up to date on the job
The quote's checks include **Materials**: it's flagged when the quote has none (if the job really needs none, tick that you've checked when approving) or when a line is missing a quantity or cost each. The job's **Materials to pick up** list starts from the quote's materials with their prices. Owners and managers see and set the **$ each** for every line (the crew sees the list without prices), with the list's **planned materials** total against the quote. After the quote, adding, changing or removing a line moves the job's planned cost by the same amount (the message says by how much), and Job costing's **Planned** column uses the list once every line on it has a price (until then, the quote's figure).

### The crew checks off materials and asks for more
Anyone on the job ticks each line off the **Materials to pick up** list as it's picked up (in the field app or on the job page). When the crew needs something that isn't on the list, **+ Need something not on the list?** lets them ask for it (what, how many, unit, why or where). It doesn't go on the list yet: it shows as **Waiting for approval** (the person who asked can **Take back** it), and the team chat gets a note. The office or the job's manager sees it at the top of the list, **🙋 asked for by the crew**, with who asked and when, and either **✓ Approves** it (owners and managers can set its **$ each** at the same time) or **Turns it down**. Once approved it's on the list to tick off and, with a price, moves the job's planned cost like any other line. Requests waiting for approval aren't counted in the picked-up count or the costs.

### Travel worked out from the customer's address
The address a customer enters on the quote request form is kept on that request (a returning customer may be quoting another property; it's also saved to the customer if they had none). Starting a quote on it measures the travel straight away: km and driving time each way from your starting location (OpenStreetMap), round trips (one per crew-day of on-site work), the crew size, and your vehicle, fuel and crew rates. The price includes it from the start. When a quote starts without an address, saving the address on the quote does the same. The job made from the quote takes the request's address as its site.

### The job address on a quote
A quote can be started without the job's address, but it can't be approved or sent until it has one. While it's missing, the quote page asks **Where is the job?** (street address and town, saved to the customer). The send checks include **Job address** as a blocking check, and sending (or marking sent) is refused without it. A street with the town on one line ("12 Elm St, Whitby", as the Travel box saves it) counts; a price change for a booked job uses the job's site address.

### Where each booking is
The Schedule page shows each booking's location under its title (📍 the job's site address, or the customer's address for a site visit or appointment), linked to the map.

### Deleting a job
The dashboard's **Sales won** is the contract value of the jobs won in the period (one per accepted quote), so a deleted job drops out of it straight away; the close rate counts requests won and lost.

Owners can delete a job outright, for test jobs and duplicates: **🗑 Delete job** when a row on the Jobs list is opened, or **🗑 Delete this job…** at the bottom of the job page. It asks first, then removes the job with its plan, crew bookings (the crew gets the cancellation), bills, the quotes made for it, photos and chat. The customer stays. When it was the request's only job, the request stops counting as won: it goes back to open (Estimate sent if it still has an open quote, otherwise Contacted), or tick **Also delete the request** to remove it and its other quotes too. A job with any payment recorded can't be deleted: close it out instead, so the money keeps its history. Managers and crew don't see it, and the server checks it's an owner.

### Final invoice when the job is completed
When a job is completed (the owner confirms it's done, or sets it to Completed), whatever of the contract isn't billed yet (change orders included, deposits and earlier bills taken off) goes on a **final invoice**, due in 15 days, with your sales tax. It goes out **with the Job completed message**: the text and the email (subject "Job completed: … · invoice …") carry the invoice number, amount, due date and its link to view and pay (`{invoice_line}`, or `{invoice} {amount} {pay_link}` in your own wording). The customer's **project page** shows it too, with **View and pay** for each invoice still owing.

The separate **Final invoice** message (Workflow → Messages & rules) only goes out when the Job completed message doesn't (it's off, or couldn't be sent). Turn Final invoice off to bill by hand. The job page's **✅ Job complete** card shows the invoice with its link and how it was sent, and the team chat gets a note.

In the job's **Invoices & payments** section:
- **Make the final invoice and send it** appears on a completed job with part of the contract never billed (completed before final invoices were automatic, or with Final invoice off).
- **Resend outstanding invoices** texts and emails the customer every unpaid invoice on the job, each with its pay link, in one message.
- **Create and send to customer** on the new-invoice form makes the invoice and sends its link in one press (or **Create without sending**). Each invoice also has its own **Send to customer**.

### Review request after every job
The **Job completed** message always asks for a review (`{review_link}` / `{review_line}`; added at the end if your own wording leaves them out). In Settings → Review requests you can save a **Google** review link and a **Facebook** review link (left empty, Facebook uses your connected Page's reviews). With both, the tracked link opens a page with a button for each, so the customer picks Google, Facebook or both, and their customer page shows where they went; with one, it goes straight there; with none, it opens a built-in page where the customer picks 1–5 stars and leaves a comment, which is saved on the customer's page, posted to the job's team chat and sent to you. Google and Facebook links are recommended, since public reviews are what bring in work. The separate, later review request (with its delay) still works as before when switched on.

### Referral rewards
Turn them on in **Settings → Referral rewards**: a percentage (up to 50%) or a dollar amount off the customer's next job. Each customer gets their own link to your quote form, shown on their customer page and added to the Job completed message (`{referral_link}` / `{referral_line}`).
- A request made through that link is marked **Referred by** them (source "referral"); you can also set it by hand on the request's page.
- When the referred request becomes a job (a quote is accepted, or it's marked Won), the referrer earns the reward and is thanked by text and email.
- Their next new quote gets the discount automatically, with a banner on the quote. If that quote is declined, the reward goes back for the next one; once it's accepted, the reward is used.

### Every accepted quote is its own job
Each quote the customer accepts gets its own new job with its own job number, named after the quote, even when an earlier quote on the same request already has a job. (The one exception: a job made by marking the request Won by hand, with no quote accepted for it yet, is taken over by the first quote accepted on that request.) A quote with no request also gets a job. The request's page and the customer's page show **→ Job J-…** beside each accepted quote, linking straight to it, and a job's plan and scope come from its own quote.

A **new price for an existing job** (Change price on a booked job) is numbered after the job with a letter: **J-APC-1001-A**, then -B, and so on. When the customer accepts it, it updates that job's contract instead of making a new job. Change orders keep their own numbers (J-APC-1001-CO1).

Quotes accepted before this change could share one job. Their quote pages say **This quote shares job J-… with Q-…** with **Make this its own job**, which gives it a new job and puts the other quote's price back on the shared one. If a quote is accepted but its job is missing or cancelled, the quote page and the request's page say so, with **Create the job** (or **Bring the job back**).

### Job walk with the customer
Before quoting, walk the job with the customer. The lead's **Site visit and team** box and the Field app (for the crew on the site visit) have **🚶 Walk the job with the customer**: the date, what was covered (measured the areas, went over the scope, checked access/parking/power/water, took before photos, noted materials or finishes, noted risks) and notes for the quote. Saving it posts a note to the team chat and moves a new request to Site visit. The office can instead record **Quote without a walk** with the reason (e.g. a repeat customer who sent photos and measurements); crew can't. "Change… → Clear this record" undoes it.

The quote's send checks include **Job walk with the customer**: it passes when the walk is recorded (or skipped with a reason) and is flagged when it isn't: no visit booked, a visit booked but not walked yet, or a past visit that wasn't marked. Like the other flagged checks, approving the quote then needs the tick that the checks were reviewed.

## Online payments

Every invoice has a private payment page (`/pay/<token>`): the invoice with tax, what's been paid, a **Pay by card** button (Stripe Checkout) and Interac e-Transfer instructions. On the Invoices tab, **Copy link** or **Send** (text and email) gives it to the customer; the customer's project page lists the job's invoices with Pay buttons.

- **Settings → Online payments** (owner): paste the business's own Stripe secret key (checked against Stripe, stored encrypted with a key derived from `AUTH_SECRET`; if AUTH_SECRET changes, re-enter it) and the webhook signing secret, and add the e-Transfer email and note. Each business has its own Stripe account, so payouts go straight to it.
- Stripe webhook: `/api/stripe/webhook/<business id>` (shown in Settings) for `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Payments are recorded when the customer comes back from Stripe and by the webhook, once each (`payments.reference = stripe:<session>`), and the invoice becomes Paid or Partial. An alert (Settings → Alerts, "Invoice paid online") goes to the team.
- Charged in `CURRENCY` (CAD by default). For local testing, `STRIPE_API_BASE` points at a stand-in.

## AI provider (DeepSeek or Claude)

AI replies (website chat, texts, WhatsApp, email, Facebook/Instagram messages and social captions) run on **DeepSeek** when `DEEPSEEK_API_KEY` is set in the Nucleus Vercel project (model `deepseek-chat`, change with `DEEPSEEK_MODEL`), otherwise on Claude with `ANTHROPIC_API_KEY`. `AI_PROVIDER=anthropic` or `deepseek` chooses when both keys are set. Conversations are stored in one format, so switching keeps history; the booking tools (open times, book a visit, hand off to the team) work the same on both. The website privacy policy names the provider in use (DeepSeek processes messages in China). Social → Phone & email shows which one is active.

## Logo set download

**Download logo set** (Social tab, Social posts, and Social → Edit website content → Logo) gives a ZIP built from the business's current name and colour: a 1080×1080 profile picture that survives Facebook/Instagram's circle crop, a square logo on white, a Facebook cover (1640×856), a LinkedIn banner (1584×396), transparent PNG logos (colour and white, 2400 px), and the SVGs. The banner tagline comes from the website's first two services. Signed-in team only (`/api/logo-set/<slug>`). A pre-made set for every Arcus brand is also in `docs/brand-png/`.

## Security

See [SECURITY.md](SECURITY.md) for the audit (headers, rate limits, access checks, secrets) and the owner checklist. Tests that use local stand-ins for Twilio/Postmark/Stripe/Meta need `NUCLEUS_TEST_APIS=1`; never set it on the live site.

## Website legal pages, cookies and disclosures

Every business website includes, filled in from Nucleus (Social → Edit website content → **Legal and privacy**: legal name, mailing address, privacy officer, privacy email, GST/HST number):

- **Cookie banner (opt-in):** Google Analytics, Google Ads and the Meta Pixel load only after the visitor accepts (Accept all / Reject non-essential / Choose by category), with Google Consent Mode set to match. A Global Privacy Control signal turns advertising off. "Cookie settings" and "Your privacy choices" in the footer reopen it; withdrawing consent reloads the page so tags are gone. No banner when no tracking IDs are set (the site's own visit counter uses no cookies).
- **Privacy policy** (`/privacy`): Canada (PIPEDA, Quebec Law 25, CASL) and US state privacy laws: privacy officer and contact, what's collected and why, consent and withdrawal, text-message terms, service providers (only the ones the business uses: Twilio, Postmark, Anthropic, Stripe, Meta, Google), cross-border storage, retention, security and breach notice, access/correction/deletion/portability/opt-out rights with response times and appeals, regulators, children, no sale of data.
- **Cookie policy** (`/cookies`): a table of every cookie and browser storage item by category, purpose and lifetime.
- **Terms of use** (`/terms`): estimates aren't binding until a written agreement; guarantee and warranty terms and how to claim; licensing and insurance; financing (third-party, on approved credit); SMS terms (STOP/HELP, rates, not a condition of purchase); AI chat disclosure; real-reviews policy; acceptable use; copyright; links; liability; governing law.
- **Accessibility statement** (`/accessibility`): WCAG 2.1 AA (AODA / ADA), with a skip link, visible focus, reduced-motion support and a contact for other formats.
- **Forms:** consent to be contacted by phone/text/email with "Message and data rates may apply; reply STOP" and links to Privacy and Terms; marketing consent is a separate, unticked, optional box (CASL/TCPA).
- **Chat:** says it's an AI, that chats are saved and shared with the team, and links to the privacy policy.
- **Footer:** legal name, address, GST/HST number, license, © notice and all legal links. Reviews page notes reviews are real and unpaid.

These are plain-language starting points. Have a lawyer review them for your business.

## Social posts (Facebook, Instagram, Google Business)

**Social posts** tab (owners and managers):

- **Ideas:** finished jobs with photos from the last 90 days that haven't been posted. **Create post** picks the before/after shots (first, last and two in between) and writes a caption with AI (Claude; a template if `ANTHROPIC_API_KEY` isn't set). Captions never name the customer or invent prices.
- **Editor:** tick up to 10 photos (job photos or website gallery; the first is the cover), edit the caption (or **Rewrite caption** with an instruction like "shorter"), choose Facebook, Instagram and/or Google Business Profile, and optionally a time. Preview included.
- **Approval:** a post must be **Approved** before it can go out; editing an approved post sends it back to draft. **Publish now** asks for confirmation.
- **Publishing:** Facebook gets one post with all photos (or schedules it itself at the exact time); Instagram gets a single photo or a carousel. Instagram can't be scheduled through its API, so scheduled Instagram posts go out on the next `/api/cron/social` run (daily with the Vercel cron; for exact times call it every 5–15 minutes from a free scheduler such as cron-job.org with `Authorization: Bearer <CRON_SECRET>`). Results link to the live posts; failures show the reason and **Try again** retries only what didn't go out.
- **Google Business Profile** (and anywhere else): **Copy caption**, download each photo, post at business.google.com, then **Mark as posted**. (Google's posting API needs separate approval from Google.)
- Calendar: Needs approval → Approved → Scheduled → Posted.

**Connect Facebook & Instagram** (Settings → Facebook & Instagram, owner, once):
1. Your Pages (with their Instagram professional accounts linked) in one Meta business portfolio.
2. A Meta app (type Business) at developers.facebook.com, added to the portfolio.
3. Business settings → System users → add an Admin system user, assign the Pages, **Generate token** (never expires) with `pages_show_list, pages_manage_posts, pages_read_engagement, pages_manage_metadata, pages_messaging, instagram_basic, instagram_content_publish, instagram_manage_messages`.
4. Paste the token (stored encrypted, shared by all businesses), then pick each business's Page.

Because you own the app, the Pages and the token, Meta's app review isn't normally needed for your own Pages; Meta may still ask for business verification.

**Facebook & Instagram messages in Messages:** in the Meta app → Webhooks, subscribe **Page → messages** and **Instagram → messages** to `https://<nucleus>/api/meta/webhook` with your `META_VERIFY_TOKEN`; set `META_APP_SECRET` (App settings → Basic) so Nucleus can check each delivery's signature. Messages create a contact (named from Facebook) and a lead, show in Messages and the Inbox (filters Facebook / Instagram), count toward replied/unreplied, and replies go back through Messenger/Instagram (Meta allows replies within 24 hours of the customer's last message). Optional: let the AI assistant answer them.

Env: `META_APP_SECRET`, `META_VERIFY_TOKEN`, optional `META_GRAPH_VERSION` (default v24.0).

## Website themes

Social → Edit website content → **Theme**. Each theme has its own header, homepage layout, inner-page banner and footer, not just fonts and colours:

| Theme | Header | Homepage |
|---|---|---|
| **Classic** | Logo left, links right | Split hero with the quote form beside it, trust bar, card grids, colour CTA band |
| **Bold** | Brand info strip + dark bar, condensed capitals | Full-bleed dark hero over your best photo, trust blocks, big numbered service rows, edge-to-edge photos, process on a brand band, featured review, dark quote section with a big phone number and the form |
| **Fresh** | Floating rounded bar with pill links | Centred hero with trust pills and the form under it, wave edge, round icon tiles, dotted-line steps, speech-bubble reviews, rounded CTA card |
| **Elegant** | Centred logo, spaced small-caps menu | Editorial hero with a framed photo (or your promise), about as a centred essay, roman-numeral service index, portfolio with one large photo, one big testimonial, consultation section |
| **Modern** | Glassy bar, links in a pill | Gradient hero, form card floating over its edge with trust cards beside it, bento services, big-number stats, swipeable photos, timeline, masonry reviews, gradient CTA card |

**Automatic** picks by trade (roofing/concrete → Bold, cleaning/landscaping → Fresh, painting → Elegant, renovations/construction → Modern), so sister businesses don't look alike. All themes use the same content and Page sections switches. Fonts are self-hosted in `site/public/fonts` (SIL Open Font License, subset to Latin).

## Website page sections

Social → Edit website content → **Satisfaction guarantee (days)** (default 14, 0 = none) sets the guarantee wording on the website, the job-completed message and the project page.

Social → Edit website content → **Page sections**: show or hide each part of the home page (trust points, services, recent projects, how it works, reviews, about, what we stand for, call to action) and edit its small label, heading and intro. Trust points, "What we stand for" and "How it works" are lists (`Title | description`, one per line); trust point icons are picked from the wording. Anything left as shown keeps following the defaults (e.g. a new warranty or licence number), and clearing a heading or list goes back to the default.

## Customer workflow

**Customer workflow** tab (each business): what customers hear from you, from booking to review.

- **Jobs** view: every active job with its journey (which messages went out, and how), the next visit and crew, the customer's project page link, an **On our way** button (with arrival time), **Post a progress update** (text and photos, resized on the phone before upload) and the activity log.
- **Messages & rules** (owner): turn each step on or off, choose text and/or email, and edit the wording with fill-ins ({name}, {job}, {dates}, {arrival}, {crew}, {link}, {review_link}…). Also the **prep guide** (rules for the customer, e.g. move furniture, allow access; trade-specific defaults), the arrival window, and when the reminder goes out.
- Steps: **Job booked** (lead marked Won), **Work scheduled**, **Visit cancelled** (scheduled work for the job deleted before it happens) (work for the job is scheduled or its time changes, with dates, arrival window and crew), **Day-before reminder** (daily job), **On our way**, **Job started** (see below), **Progress update**, **Job completed** (thank-you + tracked review link; replaces the separate review request).
- **Customer project page** (`/p/<token>`, private link, no login): the job's progress live, so the customer follows it there instead of by text. Status (Booked → Scheduled → In progress → Final check → Completed), when the crew arrives and who's coming, the prep checklist, **When we'll be there** (one entry per day; people on the same hours share a line, e.g. "Your crew: Dakota and Joseph (Painters)"; days after the first week fold under "N more days"), **Work progress** (a % bar from the crew's checklist, "6 of 18 steps done", and the scope items ticked off with the day each was finished; office instructions, pickups and sign-off photos stay with the team), **Updates** (progress posts with photos, and schedule changes and cancellations), when it was last updated, invoices with Pay buttons, a review button when done, and call/text/email buttons.
- **Invoices & payments on the job page** (people who manage invoices; "Invoices & payments" button at the top jumps to it). The contract, what's billed, paid (and cash or cheques waiting for an owner) and the job's status: "✓ Fully paid", what's owing, or what's not billed yet. Each invoice with its status, due date and payments, **Record payment** (amount defaults to the balance), the customer's pay link (copy or send) and Void. **+ New invoice for this job** fills in what's not billed yet, with any approved change orders. **Mark fully paid** for money taken outside Nucleus. The invoice number opens the invoice as the customer sees it. On the Invoices page, each invoice's job name links to that job's invoices, and the accepted quote's Payments card links there too.
- **Fully paid and Closed.** A job is **Fully paid** when its invoices cover the whole contract (before tax, change orders included) and are paid. Only confirmed payments count, so cash or a cheque someone else collected counts once an owner confirms it. It's worked out automatically whenever a payment is recorded, confirmed or removed, a card payment comes in, or an invoice is created or voided. For money taken outside Nucleus, tick **Fully paid** on the job in the Jobs list (people who manage invoices); untick it to go back to working it out from the invoices. A **Completed** job that's Fully paid moves to **Closed** by itself, and back to Completed if it stops being fully paid (a payment removed, a new invoice). Closed can't be picked by hand. The Jobs list has **Completed (unpaid)** and **Closed** tabs, and completed jobs show "✓ Fully paid", what's owing, or "Not all billed yet". Closed counts as done everywhere a completed job does (revenue, the customer's page, review requests).
- **Job started: the link to follow the job.** Once, when work starts, the customer gets one message with their project page link ("we've started work on your … Follow the progress, with photos and updates, on your project page"). Work starts at the first of: the first work day begins (checked whenever the office opens Nucleus, and by the daily run), the crew ticks or signs off the first checklist item (the job also moves to In progress), or someone sets the job to In progress. It goes by **email, or by text only if the customer has no email** (never both), so it usually costs nothing. Jobs that started more than a day before this existed never get one. Edit or turn it off in Messages & rules.
- **Quiet updates** (Messages & rules, on by default) save texts and don't spam the customer: the project page has the details, so the customer gets a text only when it matters. **Always:** job booked (with the page link), on our way, job started (email first), job completed. **Work scheduled:** the first time, then only changes to work in the next 2 days. **Visit cancelled:** only work in the next 2 days. **Reminder:** before the first visit only. **Progress updates:** on the page; tick "Also text/email the customer" when posting to send one. Anything not texted shows on the page under Updates, and in the job's journey as "📄 on page". Turn it off to text every step.
- **Add to website**: any progress photo can be copied into the website's Recent projects gallery with one click (owner; edit captions in Social → Project photos).
- Messages go out through the business's Twilio number and Postmark email and appear in the Inbox. Unchanged message templates aren't stored, so improved defaults reach you.

## Social stats

Social → **Social stats** collects reviews, followers, views, likes and comments:
- **Google Business Profile** (OAuth, `business.manage`): reviews with text, stars and reply status; rating; profile views, calls, website clicks and direction requests over the last 28 days. Your Google Cloud project needs Business Profile API access approved by Google.
- **Facebook + Instagram** (Meta OAuth): Page followers, likes and comments on recent posts, comment text, and views where Meta provides them; the same for the linked Instagram professional account.
- **YouTube** (API key): subscribers, total views, likes and comments on recent videos, and the newest comments.
- **Every other channel** (HomeStars, Houzz, Yelp, TikTok, LinkedIn, Nextdoor…): numbers entered by hand.

Connected accounts sync every morning (`/api/cron/daily`, Vercel Cron, protected by `CRON_SECRET`) and on **Update now**. Tokens are stored encrypted (AES-256-GCM, key derived from `AUTH_SECRET`). Each platform's API code lives in `src/lib/social-sync/` (`google.ts`, `meta.ts`, `youtube.ts`). If a platform changes its API, the exact error shows on that account's card. The dashboard's Marketing section shows followers and growth, reviews and the average rating, new reviews (and how many need a reply), and new comments.

## Website visit counting

The website sends one small, cookie-free beacon per page view to `POST /api/public/track/{formKey}`. A per-tab session id groups page views into a visit, and the source comes from ad/UTM tags or the referring site. Bots and headless browsers are ignored, as are views inside the Nucleus live preview and thank-you pages.

## Field app and team chat

- **View as a particular person (owners).** Team → See Nucleus as someone else → **View as a person**: pick anyone with a login (or a crew card with an email but no login yet) and see Nucleus exactly as they do: their businesses, the jobs they're booked on and their tasks for the day. Crew land in the Field app, office people on Messages. Like the role preview it's read-only, and owners can't be previewed.

Workers get their own area for when they're out on a job: **Field app** and **Team chat**, under *Team* in the sidebar.

- **Give a worker a login:** Team → add them with the **Crew** role and the businesses they work for. Crew only see the field app, team chat and their account (no leads, prices, invoices or Messages).
- **Link them to the schedule:** add them on the business's **Crew** page with the same email they sign in with. That's how Nucleus knows which visits are theirs.
- **Assign them:** on a request, the **Site visit and team** card books a site visit and assigns people (they get a calendar invite). Job work is assigned from **Schedule** as before.
- **Checking off a task: picture, note, time.** Tapping a task's box doesn't tick it straight away: it opens three steps (1 📷 take a picture of the finished work, 2 📝 leave a note, 3 🕘 the completion time, which defaults to the nearest half hour) and **✓ Confirm check off**. The picture and note are optional (not every task can be photographed); the time is required. Unticking a done task is still one tap.
- **Your tasks today.** Each crew member signs in to their own Field app: it lists only the jobs they're booked on, and a **Your tasks today** card with the checklist items they do today across those jobs (their own, plus shared ones, never the ones they were unticked from), with how many are done. A crew member can't open a job they're not on.
- **One card per task on the Field schedule.** When several people have the same task at the same time (same kind, hours, title and notes), it's one card listing everyone. A task is only split per person when it differs for them.
- **Each day's checklist on the Field schedule (owners and managers).** Owners, managers and the job's own managers see, under each day, that day's checklist items: which are checked off, by whom and when, and which are still open or were sent back. Plain crew don't see this box.
- **Assigning someone opens the job's team chat** with a note saying who's going and when. The chat belongs to the job number, so it runs from the site visit through to the finished job. The customer never sees it. Each business also has a **General** chat.
- **In the field app** a worker sees today's and the next two weeks' visits. On a job: directions, call, "I'm on my way" (texts the customer), progress updates with photos (sent to the customer's project page), texting the customer from the business number (filed under the job), and the job's team chat with photos.
- Owners, managers and staff can use the field app too (*My jobs* / *All crews*).
- **Workers answer customers on the main line.** Texts and emails from the field app go out from the business number/address and are logged under the job with the worker's name. *Call from the main line* rings the worker's phone, then connects the customer showing the business number, and logs the call (calling from their own phone isn't logged).
- **When a customer replies** about a job, its crew see *Customer replied* in the field app (free). Optionally, Inbox → Settings → *Text the crew on a job when its customer replies* also texts them a one-segment heads-up, at most once per job every 30 minutes (off by default because each text is billed).

**Linking a login to crew cards.** A login is matched to the crew cards (Schedule → Crew) in each of its businesses by email, and also to a card with **no email** that has the same name (a card added before the person had a login). Giving someone a login now fills in the email on that existing card instead of making a second card with the same name. On the Field schedule, the same block for several people (e.g. two painters' prep at 7:00) shows as one card listing the whole team. Each card lists the checklist tasks for that block (prep tasks on the prep card, work tasks on the work card; untimed tasks of the day on the work card), with the specifics. In *My jobs* a crew member sees only the tasks they do; *All crews* shows every task. Today's tasks have a **☑️ Check off** button right on the card that opens the three check-off steps (picture, note, completion time).

## AI previews of the finished work (Gemini)

In the field app (or on a request's page), take a photo of the customer's home and describe the work (e.g. "siding painted navy blue, white trim"). Google Gemini edits the photo to show it finished. Previews marked **Shown on the quote** appear on the customer's quote page as *Now / After (AI illustration)*, with a note that they're illustrations, not exact.

- Set `GEMINI_API_KEY` (create one in Google AI Studio, aistudio.google.com, under *Get API key*; billing must be on for image output) on the Nucleus project in Vercel, then redeploy.
- Optional: `GEMINI_IMAGE_MODEL` to pick a different Gemini image model (default `gemini-2.5-flash-image`).
- Each picture costs a few cents on your Google account; each person is limited to 30 an hour.

## Customer names and job names

Someone who texts or calls in is saved with only their number until you learn their name, and their request gets a placeholder title like "Text message". Neither ever reaches the customer:

- **Who is this?** The lead page shows an amber box asking for their first name and what the job is. Saving it updates the request, its quotes and its job.
- **Send forms ask.** Sending a quote, invoice or change order to someone with no name on file asks for their first name first.
- **Greetings.** Texts and emails say "Hi Sarah"; if there's still no name, "Hi there". Never a phone number.
- **Past customers.** When the number (or email) belongs to a past customer, the "Who is this?" box shows them with their past requests and a "Yes, this is Maria" button. This also finds numbers saved in a different format, and customers of your other businesses. Clicking it moves the request, texts and calls onto that customer. You can also search past customers by name or an old number. The Leads page has a "Match to past customers" button for all your old number-only leads at once; it only links exact matches to one person. New texts and calls from a known number go straight to the named customer.
- **Open, Active, Closed.** In Messages, a customer's work is grouped as Open (requests not booked yet), Active (booked jobs, scheduled or underway) and Closed (completed, cancelled or lost).
- **Job names catch up.** Jobs named after a number ("Text message – (647) 786-8803") are renamed once the name is known, for example "Painting job – Lee".
- **Default job names.** A job with no name yet is called after the business's trade: "Painting job", "Cleaning job", "Contracting job" (General Contracting). Customers see "your painting job" until you give it a real name, which then replaces the default everywhere.

## Job plan: crew instructions, checklist, timeline and crew schedule

**Approve the task list before the job starts.** Each job's checklist has an approval box at the top. The office or the job's manager checks the tasks (specific steps, crew, times) and presses **✓ Approve task list**. Until then the crew can see the list but every box is locked 🔒, the Field schedule cards say they're waiting for approval, and the job can't be set to In progress. Once approved, the first check-off starts the job. Approval can be undone while the job is still scheduled and nothing is ticked. Jobs already under way when this arrived count as approved. **Job details** (status, contract, costs) and **Job managers** show as fixed values with an **✏️ Edit** / **👤 Change managers** button that opens the form. The job's **Start / End / Work hours needed** box is shown fixed too, with **📅 Change dates & hours**.

**Photos: camera or gallery.** Checking off a task, adding a receipt and taking before photos each offer **📷 Take photo** (opens the camera) and **🖼️ Choose from gallery** (pick several existing photos). Photos from both line up as thumbnails, each removable, before you confirm (up to 10 per check-off, 6 per receipt).

**Materials to pick up.** Each job has its own **🛒 Materials to pick up** list, separate from the task checklist. It starts from the quote's materials (quantity, unit, name) the first time the job is opened; the office or the job's manager adds lines (with a note: colour, size, store), edits and removes them. Anyone on the job ticks a line off as it's picked up, and it shows who and when. It's on the office job page and the Field job page; the "Order / pick up materials" task links to it, and the Field schedule's pickup cards show "Materials list: 2 of 5 picked up".

**Duplicate crew cards are merged** (migration 0047): where one business had the same person twice (a card made before they had a login, plus one made with it), the card booked on the most work is kept, gets the login's email and any missing phone or title, and takes over the other's bookings and checklist crew; the other is switched off. Two cards with the same name but different emails are left alone.

- **What the customer sees.** Each job on the Jobs list has **👁 Customer view ↗**, and the job page has a **👁 What the customer sees** card: the customer's project page (the one their update link opens) in a phone-sized preview, live, with a button to open it full size and a copy of the link. Looking at it changes nothing.
- **Job details live in the job.** Status, contract, estimated and actual cost are edited in the **Job details** card at the top of the job (plan) page; the Jobs list links there. Start and end dates are set in the plan, and payments and Fully paid are under **Invoices & payments** on the same page.

Every job has a plan page (Jobs → "Plan & checklist", or "Job plan & checklist" on the request). The crew sees it in the Field app.

- **Job managers.** A job can have one or more managers who run its schedule, timing and checklist. By default it's whoever won the job or wrote the accepted quote. Tick managers at the top of the plan page; anyone on the team with access to the business can be picked. A Crew-role manager (e.g. a crew lead) can edit the checklist and dates in the Field app and gets a "Jobs you manage" list. Jobs → "Managed by me" lists yours, and the jobs list shows every manager.
- **Everyone on the job does every item, by default.** The crew booked on the job's schedule (by hand, not the bookings the checklist makes itself) are ticked on every checklist item. A manager unticks anyone who isn't part of an item (Edit, or Edit as a list); the item then shows "not Sam". People booked on the job later join every item except the ones they were unticked from. Ticking someone who isn't on the job's work makes the item just the people ticked. Tick everyone again and the item goes back to following the whole crew.
- **The checklist is the schedule.** An item with a from/to time books its crew (the people ticked, or the whole job crew minus anyone unticked) for that time, on every day it covers, with calendar invites. Change the time or the crew and their bookings move; remove the item and the booking is cancelled. If two items overlap for the same person, they're booked once. Prep and travel items with nobody picked by hand go to whoever works on the job that day, except anyone unticked. Material pickups only book the people ticked. There's no separate hours grid or day view.
- **Dates & work hours** sit in the checklist card, on the plan page and for a crew-lead manager in the Field app:
  - Set the job's start and end dates and the **work hours needed**, in crew hours: 2 people × 8 hours = 16. Leave work hours blank to use the quote's labour. Moving the start date moves the whole plan, and the crew's bookings, by the same number of days.
  - **Crew on this job** shows each person as a coloured tag with their hours, plus a tally: "Assigned 10 of 16 crew hours · 6 h left".
  - **Fill the remaining hours** adds a "Work" item per day for the crew you tick, on the free days between the dates. It starts at a chosen time, caps hours per day, can skip weekends and adds prep and travel before each day. Those items book the crew like any other.
  - Dates you set yourself are kept: bookings can widen them but never shrink them. Dates that come only from bookings can make the plan longer, never shorter.
  - If the crew hours assigned go over the estimate, saving says so, and the checklist card (plan page and Field app) shows an "Over the estimate" error.
  - Saving warns when someone is also booked on another job at the same time.
- **Suggested timeline.** New jobs get a timeline from their quote:
  - pick up materials the day before (listing the quote's materials);
  - prep / load the truck, then travel and set-up, on day 1;
  - the work over the job's booked days (or, before booking, as many days as the quoted labour takes for the crew size);
  - final touch-ups, clean-up and walkthrough on the last day.
  When the job is booked (start and end dates), the plan uses those days: the work runs from the first to the last booked day, and Finish is on the last day. Until then, the number of days is estimated from the quote's labour, starting the next weekday. Whenever the job's dates change, the planned days follow: they shift with the start date, and the work stretches or shrinks to the last day. Items whose dates were picked by hand stay put. Older jobs have a "Suggest a timeline" button.
- **The checklist is the crew's instructions.** One list per job, in the order the work happens. Every item has a section (Materials, Prep, Scope, Finish: plans made earlier had Set-up and Protection, which are now Prep). Titles are short ("Lay tarps", "Mask edges", "Load the truck"); the how-to is in the item's notes ("Drop cloths over every floor in the work area, edges taped down, no gaps or trip hazards"). Existing plans with the old long titles were shortened the same way, keeping any notes already written, a from and to time (date and time in 30-minute steps, e.g. Dec 11 9:00 AM – 11:00 AM) and one or more crew members, ticked from the crew on the job (others under "Other crew"), or "anyone on the job". The list shows each item as task, time and crew name tags, e.g. "8:30 AM – 9:30 AM · Dakota Ruddell · Joseph De Plaa". Each new job starts with the list for its trade, all on the timeline: set-up the first morning, the scope over the work days, finish on the last afternoon. Painting covers set-up, tarps, masking, checking every can against the colour spec, scope, finish and clean-up; there are also lists for cleaning and general jobs. Scope lines come from the accepted quote and approved change orders. Items can carry specifics, such as "Benjamin Moore Hale Navy HC-154, eggshell – north wall only". The crew ticks items off, and Nucleus records who and when. Older free-text instructions became the first item, "Instructions from the office". "Use as default" saves a job's list as the starting list for that business.
- **Crew answer their bookings.** In the Field app the job's schedule is grouped by day. For each day they're booked, the crew member taps "👍 I'll be there" or "Can't make it" (with a reason). The answer covers all their bookings on that job that day and is posted to the job's team chat for the managers and the office. The plan page's crew box shows "✓ confirmed", "no reply yet" or "✗ can't make N days", with an alert listing who can't make which day and why. If an item's time changes, the bookings it moves ask for a new answer. The My jobs list shows ✓/✗ next to each name and "Please confirm" on bookings you haven't answered.
- **Sign off each item with a photo and time.** Besides the quick tick, every item has "📷 Sign off with a photo and time": photos of the finished work (taken with the phone's camera), when it was finished (defaults to now; future times are refused) and a note. The item then shows "✓ Signed off by Sam Field · finished Thu, Dec 10, 2:30 PM" with the photos, and the job's team chat gets a note. Sign off again to add photos or correct the time. Sign-off photos are for the team only: they're not on the customer's project page, and the photo link needs a sign-in to someone who can open the job.
- **Two checks before a job is complete.** The top of the checklist shows progress ("12 of 14 items done"). When the last item is ticked or signed off, the team chat tells the job's managers, and the panel moves to the top of the job's plan page and Field page with both steps:
  1. **The manager checks the work** (any of the job's managers, or a manager in the office). They look at the work and the sign-off photos, then either **send an item back** ("↩️ Send back", with what to fix: the item is un-ticked and the crew sees "Sent back by …: what to fix") or press **✓ Work checked: send to the owner**, with an optional note. The job stays open; the team chat says it's waiting for the owner.
  2. **The owner confirms the job is done**: **✓ Confirm the job is done**. Only this completes the job (end date today), and the customer gets the completed message and review link, if those are on in Settings.

  The panel shows who checked the work and who confirmed it, with the times and notes. Sending an item back, or un-ticking one after the manager's check, clears the check, so the work is checked again. An owner who manages the job (or a job with no managers) does both steps with one button, **✓ Check the work and complete the job**. An owner can also confirm without the manager's check ("Confirm without the manager's check"), and that's noted in the team chat. Either step can finish early with items not done, by ticking "anyway". Only owners can pick **Completed** from the Jobs list's status menu; for anyone else it's greyed out, and the server refuses it. The manager can take back their check before the owner confirms, and either can reopen a completed job. Crew who aren't managers see who they're waiting for.

  On the **Jobs** list, a green banner says how many jobs are waiting for your check and opens the **Ready to check** tab. Each job shows where it is: "Checklist complete… ready for your check" with **✓ Work checked** for the manager, then "Work checked by … Confirm the job is done" with **✓ Confirm job done** for the owner (each asks before it saves), plus a link to check the work first.
- **Receipts and job costing.** Anyone on the job adds receipts and invoices in the Field app (🧾 Receipts & invoices): a photo from the phone's camera, the total, the store, materials or other (equipment rental, dump fee…), the date and a note. Material pickup items on the checklist link straight to it, and each receipt is noted in the job's team chat. Receipt photos are never on the customer's page or offered for social posts. Whoever added a receipt, the office or the job's manager can remove it. On the plan page, people who see financials get **💰 Job costing**: materials (receipts), labour (every crew hour booked on the job, including prep, travel and pickups, × each person's cost per hour from the Crew page, or the quote's labour rate if they have none) and other costs, each against the quote's estimate, with the price, profit and margin. If the job runs over the quote's cost estimate, it says by how much. The total is saved as the job's actual cost, so the Jobs list margin and the dashboard use it. Crew don't see costs or profit.
- **Edit as a list.** One table for the whole checklist: what, section, from, to and who for every item, plus blank rows to add more. Tick Remove to drop an item. Each item also has its own Edit.
- **Write out the plan.** Paste many lines at once. "Day 2-3: Cut in and roll the north wall" or "Day 1 9am-11am: Confirm colours with the customer" puts items on those days and times, counted from the job's start date.
- **Gantt chart.** The same items as the checklist, numbered and in the same order. It covers the whole job (at least a week) and scrolls sideways. Each day runs 6 AM – 8 PM, with marks at 8 AM, noon and 4 PM. Bars sit at their times and are labelled with the time and crew; changing an item's time moves its bar. Overdue items are outlined in red. "Put N undated items on the timeline" places any items without a date by their section.
- Travel, prep, pickups and breaks are crew-only: never texted to the customer or shown on their project page. Everyone gets their time in their calendar and Field app.
- Crew members only see jobs they're booked on (any kind of time counts).

## Photos: gallery, zip export and the yearly clean-up

**Photos** (sidebar, owners and managers) is a gallery of every job's photos, one card per job, newest job first, split into **Before** (photos the crew took before starting) and **After** (everything else from the job). Filter by business or search a job. Receipts stay on each job's costing.

**Before photos.** When a crew member has a job on today's tasks, the Field home and the job page ask them to take 5 before photos ("0 of 5 … 5 of 5 ✓") until the first task is checked off.

**Export.** *Photos → Storage, export & yearly clean-up* downloads a zip (owners only): one folder per business and job, files named by date, time and kind (`2026-06-03 0930 before.jpg`), plus team chat photos and a README. Leave *From* blank to export everything up to *To*; save the zip to OneDrive or any drive. The page shows how much space photos use and what has been exported so far.

**Yearly clean-up (on by default, January 15; owners can change the day or turn it off).** On that day the daily cron erases job and team chat photos more than a year old, **but only ones already exported**. Always kept: each job's 10 before-and-after photos (its 5 before photos, or else the 5 earliest, plus the 5 latest), receipts, and photos used in social posts. Owners get an email 30 and 7 days before, and a banner in Nucleus for the last 30 days. Erased photos are taken off checklist sign-offs; erased chat photos leave a note in the chat.

## Jobs list: timeline instead of the block list

Each open job on the Jobs page shows a timeline: one segment per work day (done, today, still to come), "Day 2 of 5", how many tasks are done, and a **Now** (or **Next**) line with the task happening and everyone on it. The same task at the same time for several people is one task with the whole team on it. The full schedule, crew and checklist are in the job (`src/lib/job-timeline.ts`, `src/components/JobTimeline.tsx`).

## Job setup: the manager's steps after the customer accepts

When a quote is accepted the job is created and the manager has a workflow: **Quote accepted → Pick the manager → Set the schedule (dates, hours, crew booked) → Create the task list → Approve the task list → Ready to start**. It shows as a progress bar with the next step and a Go button at the top of the job page (while the job is Scheduled), as a short "Job setup 3/6 · Next: …" line on the Jobs list until it's set up, and above the customer messages on the Workflow page. The "Quote accepted" alert links straight to it (`src/lib/job-setup.ts`, `src/components/JobSetup.tsx`).

## Scheduling with the customer

A won job isn't "Scheduled" until the customer agrees to the dates. Its status reads **Planning**, then **Awaiting Customer** once the schedule is sent (**Change Requested** if they ask for a change), and **Scheduled** once they confirm.

0. **Time to complete**: the quote builder suggests how many working days the job takes (the on-site worker-hours over the biggest crew working 8-hour days; prep and pickups not counted). Leave the box blank to use the suggestion, or type your own. The quote shows the customer "Time to complete: about N working days", and so does the box where they pick their start. The new job's first plan is laid out over those days, and Plan the job shows **Quoted to the customer: about N working days**, with a warning if the plan has the crew on site longer. Migration 0051 adds `quotes.estimated_days`.
1. **When they accept the quote** online, the customer is asked when they'd like the work done: preferred start date, which days (weekdays, any day, weekends), the hours the crew can work (from / finish by) and a note. These go onto the job. The office can enter or change them under **What the customer asked for** (for a job won by phone).
2. **The manager plans around it** in Plan the job. **📅 Start the plan on <their date>** moves the whole plan, and a warning shows if the crew is on site outside their hours.
3. **Staffing** (formerly Job managers): the manager starts as the person who made the quote and can be changed, and the crew is picked from the staff list. The picked crew is ticked on every task in the plan's Who column, where you untick anyone not on a task.
4. Once the task list is approved, **📨 Send the schedule to the customer** appears at the top of the job page, highlighted as the **Next step**, until the customer confirms. It sends the dates and the hours the crew is at the house each day (from when the crew arrives, after travel; prep and pick-ups before that are left out) with their project page link, using the **Confirm the schedule** message in Workflow → Messages & rules. Pick **Text** or **Email** each time: it starts on the way they asked to be contacted on the request (shown as "they prefer …"), Text is off when there's no phone or they've opted out of texts, and Email is off when there's no email. If it doesn't go out the way you picked, it says why so you can try the other.
5. On their project page they press **These dates work for me**, or **Need a change?** with a note. Either way the team chat gets a note and you get an alert. To rework the plan, undo the approval, change it, approve it and send it again. **They confirmed by phone** marks it confirmed by hand.

"Work scheduled", "Visit cancelled" and the day-before reminder only go out once the schedule is confirmed. The job setup steps gain **Staffing** and **Customer confirms**. Migration 0050 adds the preference columns (jobs and quotes), `jobs.crew_ids` and the schedule confirmation columns. Jobs already under way or with an approved task list count as confirmed.


**Checks against the quote.** Once every task has dates and crew, Plan the job shows the plan checked against the quote and the customer's wishes, under the timeline:
- **On-site days**: the days the crew is on site (pickups and other off-site work not counted) against the quoted time to complete.
- **Crew hours**: hours booked on the job's work against the quote's on-site worker-hours. Anything more than 15% either way is flagged.
- **Start date**: the first on-site day against the date they asked for.
- **Daily hours**: whether the crew is on site within the hours they asked for.
- **Weekdays/weekends only**: whether any on-site day falls on a day they didn't want.

If anything differs, approving the task list needs a tick saying the differences were checked. The server checks this too, and the team note for the approval lists what differed. The field app's approval works the same way.


**Every row gets a time.** When a plan that isn't approved yet has dated rows with no time (plans made before the fit, or rows added without one), opening it fills them in without moving anything already timed: work takes the day's work hours (the other work that day, or the customer's hours), travel ends when the day's work starts and lasts the drive to the job (the quote's minutes, or worked out from the distance between your starting location and the job address, else your usual drive), prep comes before travel (the quote's prep, else 30 minutes), and a materials pickup comes before prep, or 3–4 pm on a day with no work (the quote's pickup hours, else an hour). They book the crew like any other row.

**Cost and margin.** The checks also cost the plan: every crew hour it books (work, prep, travel, pickups) at each person's cost per hour (Crew page; the quote's rate when someone has none), plus the quoted materials and other costs, or the receipts when they're more. The result is set against the price. If the margin falls more than 5 points under the quoted margin, or below zero, it's flagged.

**The first plan matches the quoted hours.** A new job's plan is sized from its quote when the job is made, and again when the customer's start date and hours arrive:
- The days are the quoted time to complete.
- Each day's on-site time is the quoted on-site hours split over the crew and the days, starting at the customer's "from" hour (8:30 if they gave none). It stays within their hours: if a day's work won't fit between their "from" and "finish by", the plan gets extra days (and the days check flags them against the quote).
- Prep and travel take the quote's hours for them, or 30 minutes of prep and the usual drive when it has none (they're paid time, so they're always booked). Material pickups take the quote's pickup hours; with none quoted they have no time.

If the plan drifts off the quote (for example, Staffing picks three people for a two-person quote), the checks show **⚖️ Fit the plan to the quoted hours**. It re-times every open task, and with a different crew size it works out the days from the hours. Dates set by hand stay put.

**Direct and indirect hours.** The crew is paid for prep, material pickups and travel as well as the time on site, so both count:
- **Quote builder:** the Hours box splits **Direct (on site)** from **Indirect (paid, not on site)**, each with a subtotal, then the total paid hours. The internal costing sheet shows the same split.
- **Quote checks:** a quote with no indirect hours is flagged.
- **Plan:** prep and travel always get times, so the time is booked and paid. They use the quote's hours, or 30 minutes of prep and the usual drive (Settings → Quotes) when it has none.
- **Plan checks:** Crew hours compares paid hours (direct + indirect) with the quote's, showing both parts.

**Checks before a quote goes out.** A draft quote shows its checks above **Approve quote**:
- **Margin** against your target (Settings → Quotes, 30% by default).
- **Price above cost.** A quote below cost can't be approved.
- **Labour rates** against your crew's average cost per hour (Crew page).
- **On-site labour** and **time to complete**, both set.

Any other gap needs a tick to approve, and the server checks it too.

## Planning a job from the list

Until the task list is approved, the job page has a **📝 Plan the job** section right under Job managers (above Crew instructions & checklist): the dates box and the editable list (what, section, from, to, notes, who) comes first. Rows still missing a date or crew are highlighted and counted. The **📅 Timeline** under it is generated once every task has its dates and crew, and only then can the list be approved (the server checks too). After approval the timeline is back on top and the list folds into "Edit as a list". Each row has **Notes** for the manager (colour, product, where exactly), shown to the crew under the item. New items go in the blank rows at the bottom of the table (the separate "Write out several at once" box is gone).


The table has a **Dates** column (from on top, to below) and a **Times** column (start on top, end below), so it fits on a laptop screen without scrolling sideways. After **Save list** the rows go back in order of their start date and time: a new item moves to its place in the list, and the blank rows at the bottom are empty again.

## Changing a job's price

The contract on a booked job can't be typed over. **💲 Change the price (new quote)** (Job details → Edit) copies the quote the customer accepted into a new draft for the job. Change its lines. A manager other than the person who made it (or an owner) approves it, then it's sent to the customer ("the price for your … has changed"). The job's contract and estimated cost change only when the customer accepts it. Until then the job shows **Price change pending: $800 → $900** and what it's waiting on. Migration 0049 adds `quotes.revises_job`.

Change orders show in the same box, in a row under the price: each one's number, title, +/− amount (before tax) and status (not sent yet, waiting for the customer, approved, declined), plus **Contract with approved changes**. Each opens the change orders on the job's quote.

## Change orders

When a customer asks for something extra during a job, the crew taps **Request a change order** on the job in the field app, describes it and can add a rough estimate. The office gets a needs-reply alert and a note goes into the job's team chat.

The owner, or a manager or staff member allowed to send quotes and change orders, sets the price on the job's lead page and sends the updated price by text or email. The customer opens the link, sees the change, its tax, the original quote and the new project total, and approves by typing their name (or declines with a reason). The office can also hand over the phone with **Customer signs on this phone**. The crew can never set the final price or send it.

Approved change orders raise the job's contract value, appear on the quote page with a revised total, and can be ticked onto an invoice (the payment page lists each one). Voiding the invoice frees them up again.

## Keeping phone and texting costs down

Twilio bills each text per segment: 160 characters when every character is plain (GSM-7), but only 70 when a text contains an emoji, a curly apostrophe, a long dash or a "·". Nucleus:

- swaps curly quotes, dashes, bullets and similar characters for plain ones in every outgoing text (French accents are left alone), and drops emoji from automatic texts (AI replies, text-backs, alerts). `SmartEncoded` is also set on every send as a backstop;
- shows a live meter under every text box ("1 text", or which emoji is doubling the cost);
- never lets the AI reply to short codes or automated senders, and caps it at 8 replies per conversation per hour (the team gets one heads-up);
- sends a missed caller at most one text-back every 12 hours;
- keeps text alerts to the headline and a link (the email has the details);
- doesn't record calls or use Twilio transcription; voicemails are capped at 2 minutes.

Inbox → Settings shows this month's Twilio bill (read from Twilio's Usage API, cached 15 minutes, for the whole Twilio account) and each business's texts, billed segments and call minutes.

## Users and roles

| Role | Can see and do |
|---|---|
| **Owner** | Everything across all businesses, including Team, business settings, and adding or archiving businesses |
| **Manager** | Everything in the businesses assigned to them (dashboards, revenue, invoices, payments, job costs). No Team or business settings |
| **Staff** | Leads, contacts, jobs (no contract values, costs or margins) and schedule for their assigned businesses. No dashboards or invoices |

- **First run:** when there are no users, `/login` shows a setup screen. Enter the setup code (the `OWNER_PASSWORD` env var) to create the first owner account. After that, `OWNER_PASSWORD` isn't used for signing in.
- **Removing access:** deactivating someone on the Team page signs them out of every device immediately. Their records stay, attributed to them.
- **Password resets:** the owner sets a new password on the Team page, which signs that person out everywhere. Changing your own password on the Account page signs out your other devices.
- **Attribution:** leads, invoices, payments and appointments record who created them.
- Permissions are enforced on the server in every action and page (`src/lib/session.ts`), not just hidden in the UI.


**Also on the crew.** Any login can also work in the field: tick *Also on the crew* on Team (shown as "Staff + Crew"). That gives them a crew card (Schedule → Crew) with their login email in each business they can access, so they can be put on site visits and jobs and see them under My jobs in the field app, while keeping their own role's access. Unticking switches the cards off (kept, so ticking again restores their phone and calendar link). Crew-role logins get their cards automatically.

**View as (owners).** Team → *See Nucleus as someone else* has a button for each role: Manager, Staff and Crew. You see that role's menus, pages and permissions across all your businesses. Crew view shows every crew's jobs in the field app, since you're not on any one crew. A yellow bar across the top lets you switch roles or exit. Previews are read-only: every save, send or delete is refused, and opening chats doesn't mark anything read. Only owners can use it.

## Running locally

Requires Node 20+ and Postgres 14+.

```bash
cp .env.example .env          # set DATABASE_URL, OWNER_PASSWORD, AUTH_SECRET
npm install
npm run db:migrate            # create tables
npm run db:seed               # optional: 2 demo businesses with 12 months of data
npm run dev                   # http://localhost:3000
```

The seed creates demo logins that all use the password `demo-password`: `owner@example.com`, `manager@example.com`, and `staff@example.com` (Business One only).

`npm test` runs the tests in `tests/` (invoices, quotes, the morning brief and the migrations). It makes its own empty database on the same local Postgres and drops it afterwards, so your data isn't touched. GitHub runs these on every push, along with an empty-database setup and the build and type check of both apps (`.github/workflows/checks.yml`).

`npm run db:seed -- --reset` wipes all data, including users, and re-seeds. Before entering real data, run the reset and then delete the demo businesses (or don't seed at all).

## Stack

- **Next.js 15** (App Router, server components and server actions), **TypeScript**, **Tailwind CSS 4**
- **Postgres** via **Drizzle ORM** (`src/db/schema.ts`, migrations in `drizzle/`)
- Email + password accounts with roles: scrypt password hashes, HMAC-signed session cookies (`src/lib/auth.ts`, `src/lib/session.ts`, `src/middleware.ts`)

### Conventions

- Every business-owned table has `business_id`, and every query and action is scoped by it.
- Money is stored as **integer cents**.
- Schema changes: edit `src/db/schema.ts`, then `npm run db:generate && npm run db:migrate`. **Run `npm run db:migrate` against production (Neon, direct connection string) before deploying code that includes a new migration.**

## Layout

```
src/
  app/
    actions.ts               all server actions (create/update)
    login/                   sign-in
    (app)/page.tsx           combined dashboard
    (app)/b/[slug]/…         per-business pages
  components/                Dashboard, charts, KPI cards, forms
  db/                        schema, client, seed
  lib/metrics.ts             all KPI queries (shared by both dashboards)
```

## Roadmap

1. **Payments:** Stripe (one account per business via Connect), online invoice pay links, ACH, consumer financing.
2. **Estimates:** price book, line-item estimates with markup, good/better/best options, e-signature, deposit on signing.
3. **Website:** public site per business (services, service-area pages, gallery, reviews) with a quote form that posts straight into Leads with UTM attribution.
4. **Marketing:** SMS/email (Twilio, Resend), speed-to-lead auto-reply, estimate follow-up sequences, review requests, campaigns.
5. **Scheduling+:** online booking for site visits, Google Calendar sync, reminders.
6. **Analytics+:** marketing spend per source → cost per lead/ROI, QuickBooks sync.
7. **Accounts+:** "forgot password" emails and invites (needs an email provider), optional two-factor login.
