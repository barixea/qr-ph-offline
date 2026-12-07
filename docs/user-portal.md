# QR Ph User Portal pilot

The portal and admin panel use the same Supabase project. Deploy the portal as a separate Vercel project with its own domain. Portal users can generate and download their own saved QRs. Admins manage access and active receiving accounts under **Account → User portal management** and review portal audit records under **History → Portal activity**.

## Deployment

1. Apply [user-portal.sql](../supabase/user-portal.sql) to the existing Supabase project after the admin migrations, then apply the [receiving QR migration](../supabase/migrations/20261207184740_allow_instant_portal_receiving_qr.sql). Keep public sign-up disabled.
2. Deploy the admin build with the new portal-management controls on the existing admin project. Leave `QR_SITE` unset there.
3. Create a separate Vercel project for the portal using the same repository. Set `QR_SITE=portal` for both build and runtime. Set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and a server-only `SUPABASE_SECRET_KEY` for the same Supabase project. Use a dedicated secret key for the portal deployment. The checked-in build command selects the portal automatically when `QR_SITE=portal`.
4. Create a confirmed, named user in Supabase Auth, then allow that email in **User portal management**. The user can sign in, save a receiving QR, and immediately generate and download QRs.

`npm run build:portal` builds the user site locally. For local Vercel development set `QR_SITE=portal` for runtime as well. Use a test Supabase database.

## Pilot rules

- One active receiving account per user. Saving a different receiving QR replaces the current account. Existing pending first accounts become active for enabled users, and existing active accounts retain their payment destination.
- Twenty new QRs per user per Philippine calendar day. A database transaction checks the limit and saves each QR with its audit event. Reopening or downloading a saved QR does not count again.
- User-supplied names apply to the payment-card display. The receiving account and name in its payment code come from the saved receiving QR.
- Portal requests are authorized on the server. User-facing saved QR queries are scoped to the authenticated user ID and omit audit fields. Audit records capture successful sign-ins, generations, the Vercel-observed IP when available, the reported user agent, and the exact QR payload and fingerprint for generation. Admins can inspect recent records. Define a lawful retention policy and restrict production access to those records.
- Suspending access blocks future portal requests. Previously downloaded static payment QRs can still be scanned. Paid additional recipients and billing are outside this pilot.
