# QR Ph User Portal pilot

The portal and admin panel use the same Supabase project. Deploy the portal as a separate Vercel project with its own domain. Portal users can generate and download their own saved QRs. Admins manage access and active receiving accounts under **Account → User portal management** and review portal audit records under **History → Portal activity**.

## Deployment

1. Apply [user-portal.sql](../supabase/user-portal.sql) after the admin migrations, then apply the [receiving QR migration](../supabase/migrations/20261207184740_allow_instant_portal_receiving_qr.sql) and [QR expiry migration](../supabase/migrations/20261208034108_expire_portal_qrs.sql) in order. Keep public sign-up disabled.
2. Deploy the admin build with the new portal-management controls on the existing admin project. Leave `QR_SITE` unset there.
3. Create a separate Vercel project for the portal using the same repository. Set `QR_SITE=portal` for both build and runtime. Set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and a server-only `SUPABASE_SECRET_KEY` for the same Supabase project. Use a dedicated secret key for the portal deployment. The checked-in build command selects the portal automatically when `QR_SITE=portal`.
4. Create a confirmed, named user in Supabase Auth, then allow that email in **User portal management**. The user can sign in, save a receiving QR, and immediately generate and download QRs.

`npm run build:portal` builds the user site locally. For local Vercel development set `QR_SITE=portal` for runtime as well. Use a test Supabase database.

## Pilot rules

- One active receiving account per user. Saving a different receiving QR replaces the current account. Existing pending first accounts become active for enabled users, and existing active accounts retain their payment destination.
- The portal blocks QR Ph receiving accounts that identify MariBank or SeaBank Philippines in their routing data. Previously saved accounts are checked at generation, and matching saved QRs are unavailable in the user portal.
- Five new QRs per user per Philippine calendar day. A database transaction checks the limit and records each generation. Expired QRs still count toward the day’s limit. Reopening or downloading a saved QR does not count again.
- Saved QRs expire five hours after generation. The portal hides them at expiry and a scheduled database job clears their payment payloads every minute. Admin History retains the audit metadata and fingerprint. Previously downloaded static payment QRs can still be scanned.
- The display name appears on the payment card, in Saved QRs, and on both PNG downloads. Enable **Include custom name in the QR** to encode up to 25 basic Latin characters in the QR's name field. The receiving account comes from the saved receiving QR.
- Portal requests are authorized on the server. User-facing saved QR queries are scoped to the authenticated user ID and omit audit fields. Audit records capture successful sign-ins, generations, the Vercel-observed IP when available, and the reported user agent. Admins can inspect recent records. Define a lawful retention policy and restrict production access to those records.
- Suspending access blocks future portal requests. Paid additional recipients and billing are outside this pilot.
