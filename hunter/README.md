# Hunter

Hunter is its own product, with a secondary "by Legyn" connection. Its logo is the Hunter wordmark with a pink dot; the favicon uses the dot alone. The radar retains its original opportunity readout. The particle canvas uses a fixed particle budget, caps pixel density, pauses when the tab is hidden, and renders a still field for reduced-motion preferences. Ambient glows use CSS transforms; decorative layers do not intercept clicks.

Hunter lives at `/hunter/`. The homepage uses minimal expandable preview cards; Hunter keeps its own separate board and full-detail design. Clicking a homepage preview reveals the brief and a “Hunt bounty” link to that specific Hunter listing. The homepage currently shows sample listings matching Hunter's examples. A future shared feed should display only approved/published Hunter bounties through the homepage's preview template, never pending submissions. It is a static application compatible with the site's existing hosting.

## Current behavior

Clicking a Hunter card opens a full-page listing at `/hunter/?bounty=ID`, with a reward sidebar, Details/Submissions tabs, optional eligibility/resources/terms, a winner announcement date, related listings, and comments with one level of replies. Shareable URLs and browser back navigation work; the homepage's separate card design is unchanged. Bookmarks are stored in this browser per account, not synchronized between devices.

Hosts can use `# Heading` and `- list item` lines in long briefs. All authored text is escaped; raw HTML is not rendered. Resource links accept HTTP/HTTPS only. The additional fields live in the bounty's `details` JSON column. They are included in the existing brief/reward lock once work has been submitted.

Comments require a verified email, are capped at 30 per account per day, and are public only on approved listings. Replies must point to a top-level comment on the same bounty. Authors can remove their own comments; Core team moderation requires MFA. Removed comments retain a placeholder so their replies remain readable. Commenter email addresses and account IDs are not exposed publicly.

For existing databases, apply `migrations/003-bounty-detail-comments.sql` after migration 002. New installations run the complete `schema.sql` once. Staging verification against the connected Supabase project is still required; local tests mock Auth and Storage identity.

With empty `config.js` values, Hunter is explicitly a browser-local preview. Six example missions demonstrate the cards and reward types. Test accounts are personas, not real authentication, and preview data must never contain private information. Sample missions are never loaded into a configured production database.

With Supabase configured, users can create accounts, verify email, sign in, reset passwords, enroll an authenticator, post bounties, submit work, and manage their activity. Hosts submit a brief, deliverables, selection criteria, skills, deadline, reward terms, and private contact email. They receive a persistent under-review notice. The Core team can publish directly from the queue; an interview is optional and is not a prerequisite. The approval queue supports manual publication and rejection with feedback. Reviewers cannot approve their own listings. Editing a bounty sends it back to review; a brief or reward cannot be changed after someone submits work. Hosts can select one submission and mark a bounty complete.

Submissions are links to work. Contributors choose public visibility; hosts and verified reviewers can see private submissions. No participation fee. A single reward recipient is supported in this version. Reward payment and equity agreements happen between the host and contributor; Hunter does not process payments, escrow funds, or issue equity.

## Storage and account research

| Option | Accounts | Records and documents | Fit |
| --- | --- | --- | --- |
| Supabase (recommended) | Email/password, verification, reset, TOTP MFA | Relational Postgres plus private Storage buckets | One system for ownership, moderation, submissions, and accounts; database policies enforce access |
| Firebase | Firebase Authentication | Firestore plus Cloud Storage | Viable managed alternative, with a different document data model and security rules |

Use Postgres for bounty briefs, offers, deadlines, review decisions, and submission metadata. Host face photos for Pay It Forward bounties use the private `hunter-host-photos` Supabase Storage bucket. Only the host and MFA-verified Core team can access photos during review; approved listing portraits can be served to visitors through signed URLs. Uploaded work remains link-based. Future confidential contract attachments should have their own private bucket.

The default board sort is Pay It Forward first, with newer bounties first within each group. Visitors can choose explicit newest/deadline sorting or use the dedicated Pay It Forward filter. These hosts must submit their name, a clear photo of their face, a personal story of 80–5,000 characters, and consent to display them after approval. Cards show a large rectangular photo; detail pages introduce the host with a portrait and full story before the brief. The browser accepts JPG/PNG/WebP up to 2 MB, crops to a 640-pixel square, and re-encodes JPEG pixels to strip source metadata. The database verifies that a photo object exists and belongs to the host. This is a photo requirement, not automated identity verification; the Core team checks that the image actually shows the host's face.

Existing databases apply `migrations/004-host-stories.sql` after migration 003. Existing unfinished Pay It Forward listings return to review until their hosts add a story. Stories stay private with the pending bounty, and become public only after approval. Both submission and publication enforce the story requirement in the database.

Fresh installations use the updated `schema.sql`. If the earlier Hunter schema is already installed, run `migrations/002-host-photos.sql` once instead. It adds the photo bucket and policies and returns existing incomplete Pay It Forward listings to review until hosts provide photos. Configure a maintenance task to remove unreferenced failed/abandoned uploads older than 24 hours via the Storage API; do not directly delete Storage metadata rows.

Supabase's checked pricing lists a Free plan with 500 MB database, 1 GB file storage, and 50,000 monthly active users, with inactivity pausing. Pro starts at $25/month and includes daily database backups. Verify pricing when choosing a plan; file objects need their own backup strategy.

Sources checked for this implementation:

- [Superteam Earn](https://superteam.fun/earn): opportunity browsing, disciplines, sponsor flow, and a shared contributor profile.
- [Supabase pricing](https://supabase.com/pricing)
- [Supabase Auth](https://supabase.com/docs/guides/auth)
- [Database row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Storage access control](https://supabase.com/docs/guides/storage/security/access-control)
- [Storage buckets](https://supabase.com/docs/guides/storage/buckets/fundamentals)
- [Password security](https://supabase.com/docs/guides/auth/password-security)
- [Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits)
- [Firebase Authentication](https://firebase.google.com/docs/auth)

## Connect production

1. Create a Supabase project under Legyn's account. Run `schema.sql` once in its SQL editor. Keep this a dedicated project or review its namespaced objects before applying to an existing project.
2. Enable email/password Auth with **email confirmation enabled**. Set a server-side minimum password length of 12, enable leaked-password protection if your plan supports it, and keep email-change confirmation enabled. Configure production SMTP for confirmation and reset emails, exact Site URL, and exact allowed redirect URLs for `/hunter/`. Do not use wildcard production redirects. Enable TOTP MFA.
3. Register and verify your own account. In the SQL editor, insert its UUID into the admin allowlist. Admin status never comes from editable profile metadata:

```sql
insert into public.hunter_admins(user_id)
values ('YOUR_VERIFIED_AUTH_USER_UUID');
```

4. Put only the Supabase project URL and publishable/anon key into `config.js`. Never put a service-role key, database password, SMTP password, or signing secret in the frontend or Git. The app fails visibly on a configured backend error instead of falling back to fake data.
5. Sign in and enroll TOTP through Account. The database requires an `aal2` session for private reviewer reads and approval actions. Keep recovery procedures and admin account management in Supabase's trusted dashboard.
6. Test using separate host, contributor, and admin accounts on a staging project before public use. Verify emails, password reset delivery, MFA challenges, and expired-session handling against the actual service.
7. Deploy the static files with HTTPS. Set HTTP headers at the host: `Content-Security-Policy` including `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, and a strict referrer policy. The page also includes a CSP meta policy; meta policies cannot enforce frame ancestors. Keep dependencies pinned and reviewed.

Sessions use sessionStorage instead of long-lived localStorage. Passwords are handled by Supabase Auth and never stored by Hunter. Browser JavaScript can access session tokens, so escaping, safe URLs, CSP, dependency control, and HTTPS remain important. An HttpOnly-cookie backend would require adding a server to this static site.

The database enforces ownership and verified email for submissions, denies direct client mutations, limits new bounties to 10/day and submissions to 30/day per account, and records moderation decisions in a protected audit log. Those limits complement Auth's rate limits; they are not bot protection. Add a configured CAPTCHA integration before a broad public launch if abuse becomes likely.

## Approval delivery

New bounty records immediately appear in the admin approval queue after refresh. Host contact email are visible only to the host and MFA-verified admins. Review notes are private while pending and cleared from the public record on publication; the private moderation log retains the decision.

Automatic admin email notifications are not connected. To add them, configure a Supabase database webhook on new pending bounties to a server/Edge Function that verifies webhook authorization and sends through your mail provider. Keep recipient and mail API keys in server secrets; send a dashboard link, not private brief contents. Email verification/reset emails are separate and require SMTP setup above.

## Verify locally

Run `npm run dev` from `legyn-app`, then open `/hunter/`. `npm run test:hunter` runs the actual PostgreSQL schema in an isolated PGlite database with mocked Supabase identity functions. It checks ownership, private data access, forbidden privilege escalation, MFA requirements, manual approval, duplicate submissions, reward locking, and winner selection. This does not replace staging checks against Supabase Auth and RLS.

Local preview uses a dependency-free server bound to `127.0.0.1`. It serves an explicit allowlist of public pages/assets and never lists directories. Git metadata, environment files, SQL migrations, documentation, and dependency folders return 404. Home links point to HTML files rather than `/`, so opening the static homepage as a local file cannot navigate the logo to the filesystem root.
