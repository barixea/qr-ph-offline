# QR Ph Team

The team build retains the payment card, QR display, and PNG export from QR Ph Offline. Admins can generate individual QRs or save up to 20 QRs at a time for one approved recipient. **Saved QRs** is shared by all admins, who can open, enable, disable, or delete codes. **History** shows the latest 100 generations and has its own delete action.

From **Export**, choose a saved QR to download its PNG or payment card. The saved QR's name is used in the filename and on the payment card. **Download QR** exports the bare QR image. The code carries the custom name only if **Include custom name in the QR** was selected when it was generated.

In **Account settings**, admins can change their own password by entering the current password. After a successful change, they sign in again with the new password. Admins can also save a nickname and turn on **Show only my nickname in History** to replace their email on past and future entries. History identifies removed accounts as **Former admin**.

## Configure the admin workspace

1. Create a Supabase project and run [team.sql](../supabase/team.sql), [saved-qrs.sql](../supabase/saved-qrs.sql), and [account-settings.sql](../supabase/account-settings.sql) in that order in the SQL Editor. For a deployment that already has saved QRs, apply only `account-settings.sql` before deploying this update.
2. Turn off **Allow new users to sign up** under Supabase Auth settings. Under **Authentication → Users → Add user → Create new user**, use each approved admin's own email and a unique password. Provision the account directly and share any initial credential privately. Copy the user's UUID and grant access with the SQL below. Removing the membership revokes access to the team API.
3. Connect the GitHub repository to the Vercel project and set **Production → Branch Tracking** to `team-admin-panel`. Vercel Hobby is for personal or noncommercial use. [Vercel terms](https://vercel.com/legal/terms#hobby-plan)
4. Set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY` in Vercel's Production environment and deploy the branch. Keep the secret key in server environment variables. The included `vercel.json` selects the admin build.
5. Sign in as an admin. Under **Manage recipients**, upload or paste a receiving QR issued by your bank or wallet. Confirm the recipient and amount with the intended payment apps before using any generated QRs.

```sql
insert into public.team_members (user_id, role)
values ('REPLACE_WITH_AUTH_USER_UUID', 'admin')
on conflict (user_id) do update set role = excluded.role;
```

For email invitations or password recovery by email, configure [custom SMTP in Supabase](https://supabase.com/docs/guides/auth/auth-smtp) before offering those flows to admins.

To develop locally, run `npm ci` and `npm test`. Use `npx vercel dev` with Supabase configured to exercise the sign-in and API.

History records QR generation. Confirm payments in the receiving bank or wallet. Deleting a history record leaves any saved QR available, and deleting a saved QR leaves its history record. Disabling a recipient prevents future generation through the panel. Disabling a saved QR blocks opening it from the panel. Copies already issued can still be scanned.

The existing `npm run build` command still produces the standalone offline HTML file.
