# MADA Nursinghome website — design

Date: 2026-12-06
Status: draft for approval

## Intent and why
Rebuild https://madanursinghome.com/ (MADA Nursinghome, ศูนย์ดูแลผู้สูงอายุและผู้มีภาวะพึ่งพิง, อ.พาน จ.เชียงราย) as a multi-page site. The owner works with AI end to end (code, deploy on Cloudflare, content edits through chat), the same working method as the เบอร์โทร.com / Poonsap project, but not its stack or features.

Visitor (assumed, owner has not stated otherwise): a family member of a patient or elder, judging trust and price, who then calls or messages on LINE. Success = more calls, LINE chats and visit bookings; the site is also findable on Google for searches like "ศูนย์ดูแลผู้ป่วยติดเตียง เชียงราย".

## Goals
- Look trustworthy and calm; load fast on mobile (most visitors are on phones).
- Sticky call / LINE buttons on every page.
- Separate pages per service so each can rank in search.
- Owner can change prices, photos and text by asking Claude; nothing to maintain by hand.

## Non-goals
- No database, admin panel, user accounts, online payment or booking calendar.
- No English version in this phase (Thai only).
- No blog in this phase.

## Anti-goals
- A prettier site that is slower or harder to change than today's.
- Costs or quota limits (Poonsap hit D1 and Neon quotas; this site must not depend on any metered database).

## Constraints
- Hosting on Cloudflare, static assets only (free tier).
- Content comes from the current site (text, 27,000 THB/month starting price, phone 096-264-2692 (the old second number 088-225-2240 was dropped by the owner), address 129 หมู่ 19 ต.เมืองพาน อ.พาน จ.เชียงราย 57120, Facebook "MADA NURSINGHOME-สาขาพาน เชียงราย", handle @MADANURSINGHOME). Gallery photos must be taken from the current site or supplied by the owner.
- Folder: D:\madanursinghome (new, separate from the Poonsap files; not a git repo yet).

## Approaches considered
- A. One-page restyle: cheapest, but weak for search.
- B. Multi-page static site (chosen by owner): home, rooms and price, one page per service, gallery, contact with map and a visit-request form. Free, fast, content edited via chat.
- C. Poonsap-style Next.js + database + admin: rejected, too heavy for rarely changing content and has a history of quota outages.

## Pages (proposal)
1. Home: hero, why choose us (single-storey, VIP and shared rooms, physio room, near town), starting price, services, gallery strip, team, contact.
2. Rooms and prices.
3. Services: elderly care, bedridden patients, stroke/paralysis, Alzheimer's, post-surgery recovery (one page each), plus physio, occupational therapy, nutrition, ambulance, activities, hydrotherapy.
4. Gallery.
5. Contact: phones, address, map, visit-request form.

## Decided by the builder's call (owner may change)
- Static site generator: Astro, deployed to Cloudflare with Wrangler.
- Visit-request form: a small Cloudflare Worker that forwards the message to LINE Notify-equivalent or email (to be confirmed with owner), with a spam check.
- Design: warm, soft colors taken from the existing logo (purple heart), large readable Thai type (Noto Sans Thai / Sarabun), high contrast for older readers.
- SEO: per-page titles, descriptions, LocalBusiness structured data, sitemap.

## Calls made after the builder check (my calls, owner may change)
- Dedicated pages only for the five patient programs (elderly, bedridden, stroke/paralysis, Alzheimer's, post-surgery). Physio, occupational therapy, nutrition, ambulance, activities and hydrotherapy are sections on one Services page, so no page is thin.
- URL slugs are romanised (e.g. /services/alzheimers).
- Team section uses only what the current site says (multidisciplinary doctors/nurses/aides). No names, photos, licences or testimonials unless the owner supplies them.
- Analytics: Cloudflare Web Analytics (no cookies, no consent banner) plus click counts on call/LINE buttons. The form states what data it collects and tells visitors not to send patient medical details.
- Map: a link to Google Maps plus a static image, not an embedded iframe, for speed.
- Delivery target for this phase: deployed to a workers.dev preview URL. Switching madanursinghome.com over (redirects, DNS) is a separate step after the owner approves the preview.
- Until the form destination is decided, the form is replaced by tel: and LINE links only.

## Features from research (2026-12-06; sources are mostly agency blogs, so treat as informed opinion)
Must: sticky call + LINE buttons; short visit-request form (name, phone, who is the patient and their condition, preferred day) with a "Request a visit" button; price shown as "from 27,000 THB/month" plus what is included and what costs extra; plain-language explanation of each program; real photos and a short walkthrough video; FAQ (what to bring, visiting hours, how admission works, what happens in an emergency); address, map and travel time from Phan town and the nearest hospital; HTTPS and a short privacy note (PDPA).
Should: Google Business Profile kept consistent with the site (name, address, phones); LocalBusiness structured data; daily-life section (meals, activities, hydrotherapy); a "choosing a care home" checklist page for families; reviews only if real and permitted.
Later: virtual 360 tour, blog articles on elder care, English version, a family update channel on LINE.
Not verified: Thai legal requirements for advertising a care home or displaying a licence; the owner should confirm what must appear.

## Left to the builder
Exact layout, copywriting polish (kept faithful to the facts above, no invented claims such as certifications or prices not on the current site), image optimisation.

## Open items needing the owner
- Where the domain's DNS is managed, and whether it may move to the owner's Cloudflare account.
- Where visit requests should go (LINE or email) and the LINE ID.
- Whether to keep the current host running until the new site is ready.
