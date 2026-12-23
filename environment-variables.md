# Eventnexus Environment Variables

This document defines the environment variables planned for Eventnexus.

Do not store real secrets in this repository.

## Variable Naming Rules

- `PUBLIC_*` variables may be exposed to browser code.
- Non-public variables must only be used server-side.
- Secret values belong in local `.env` files and Cloudflare environment variables.
- `.env` and `.env.*` files must stay ignored by git.
- `.env.example` may be committed because it contains names and empty placeholder values only.
- Detailed secret-handling rules live in `security-rules.md`.

## Public Variables

### `PUBLIC_SITE_URL`

Purpose:

- canonical public site URL
- SEO metadata
- absolute links

Example:

- local: `http://localhost:4321`
- production: `https://eventnexus.eu`

Browser exposure:

- safe

### `PUBLIC_SUPABASE_URL`

Purpose:

- Supabase project API URL when browser-safe Supabase features are added

Browser exposure:

- safe when used with the public anon key and correct Row Level Security

Current status:

- planned, not required until Supabase integration begins

### `PUBLIC_SUPABASE_ANON_KEY`

Purpose:

- public Supabase anon key for browser-safe Supabase client usage

Browser exposure:

- allowed only when Row Level Security policies are correct

Current status:

- planned, not required for the first static scaffold

## Server-Only Variables

### `SUPABASE_SERVICE_ROLE_KEY`

Purpose:

- server-side insertion into lead-capture tables
- admin-only backend operations

Browser exposure:

- never

Rules:

- never commit this value
- never expose through client-side code
- store in Cloudflare environment variables for production
- store only in local `.env` for development

### `SUPABASE_PROJECT_ID`

Purpose:

- project identification for tooling, logs, and documentation

Value:

- `yzsoczlghgcqitevamfo`

Browser exposure:

- safe, but not necessarily needed in browser code

### `RESEND_API_KEY`

Purpose:

- Resend API authentication for transactional email notifications

Browser exposure:

- never

Current status:

- planned for lead/contact notifications

### `RESEND_WEBHOOK_SECRET`

Purpose:

- signing secret for verifying Resend inbound webhook payloads at `POST /api/webhooks/resend`

Browser exposure:

- never

Current status:

- implemented as webhook receiver

### `EVENTNEXUS_PROJECT_MAIL_SEND_ENABLED`

Default off. Requires the client draft flag, reviewed migrations and admin access verification, and the internal test flag off. Sends one explicitly confirmed saved and eligible customer draft. The current inquiry email and exact content must match the database claim; uncertain attempts are never reclaimed. No bulk or automatic sending. Keep off pending explicit production rollout.

### `EVENTNEXUS_PROJECT_MAIL_CLIENT_ENABLED`

Default: `false`. Exact `true` enables the admin-only customer draft preview and save path after the customer-draft migration. Keep disabled in production until rollout is explicitly approved. This flag alone never sends an email: the separate customer send flag is also required. Internal draft and test-email controls are independent.

### `EVENTNEXUS_PROJECT_MAIL_RECEIPTS_ENABLED`

Server-only, off unless set to `true`. This enables recording supported signed Resend delivery events and displaying matched receipts in admin project history. It does not enable sending email.

Apply the reviewed `adm006_project_message_delivery_receipts` migration first. Configure the Resend endpoint for `email.delivered`, `email.bounced`, `email.failed`, `email.suppressed`, and `email.complained` with its existing signing-verification setup. After deployment, separately authorize activation and verify the receipt path. Turning the flag off restores acceptance-only status and generic webhook handling without deleting recorded receipts. The switch does not backfill previously handled events.

### `EVENTNEXUS_PROJECT_MANUAL_REPLY_ENABLED`

Default off. After the reviewed additive `adm006_manual_project_replies` migration and explicit operator approval, exact `true` enables the protected project page to record a manually reviewed, plain-text incoming reply and display its manual history. The expected recipient is the single configured mailbox parsed from `RESEND_FROM_EMAIL`. This is not a verified provider receipt, does not access the receiving API, and does not send anything. Switching off hides the manual panel without deleting records. Keep automated inbound and customer-send flags unchanged.

### `EVENTNEXUS_INBOUND_MAIL_ENABLED`

Server-only, off unless set to `true`. Enable only after the additive inbound review migration, green main build and an explicitly authorized production configuration. The provider endpoint `/api/inbound/resend` returns JSON 503 until configured; disable the provider endpoint before turning the flag off. Inbound review cannot send email.

### `EVENTNEXUS_INBOUND_MAIL_RECIPIENT`

One explicit bare mailbox address for the EventNexus inbound review. Events not matching this declared recipient and ambiguous forwarding or multiple recipients are ignored before database access. This filter alone does not establish SMTP envelope isolation: keep the feature off until provider destination evidence or domain/account isolation is verified. Do not broaden shared-account credential access.

### `RESEND_INBOUND_WEBHOOK_SECRET`

Separate server-only signing secret for the existing inbound webhook; do not reuse the delivery-receipt signing secret. Subscribe only to `email.received`.

### `RESEND_INBOUND_READ_API_KEY`

Optional server-only credential for deliberate admin text retrieval from Resend's receiving API. Verify existing approved read access; absence or rejection leaves the preview unavailable. Do not silently use the outgoing key or expand its permissions. Metadata remains visible without this credential.

### `RESEND_FROM_EMAIL`

Purpose:

- sender address for automated lead and contact notifications sent through Resend

Browser exposure:

- server-only

Current status:

- planned

### `LEAD_NOTIFICATION_EMAIL`

Purpose:

- destination address for new lead and contact notifications

Browser exposure:

- do not expose unless intentionally displayed as a public contact address

Current status:

- planned

## Optional Future Variables

### `TURNSTILE_SITE_KEY`

Purpose:

- Cloudflare Turnstile public site key for spam protection

Browser exposure:

- safe

### `TURNSTILE_SECRET_KEY`

Purpose:

- server-side Turnstile verification

Browser exposure:

- never

### `PUBLIC_ANALYTICS_ID`

Purpose:

- Google Analytics (GA4) measurement identifier

Browser exposure:

- safe, treated as a public identifier

Current status:

- implemented, Measurement ID: `G-S8SSSCPTG9`

### `PUBLIC_ANALYTICS_ENABLED`

Purpose:

- enable or disable analytics in specific environments

Browser exposure:

- safe

Current status:

- optional, defaults to enabled when `PUBLIC_ANALYTICS_ID` is set

## Environment Placement

### Local Development

Use:

- `.env`

Do not commit:

- `.env`
- `.env.local`
- `.env.production`
- any file containing real secret values

### Cloudflare Pages

Set production and preview values in Cloudflare Pages environment variables.

Required later for Supabase lead capture:

- `PUBLIC_SUPABASE_URL`
- `PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`

Optional later:

- `RESEND_API_KEY`
- `RESEND_FROM_EMAIL`
- `LEAD_NOTIFICATION_EMAIL`
- `TURNSTILE_SITE_KEY`
- `TURNSTILE_SECRET_KEY`
- `PUBLIC_ANALYTICS_ID`
- `PUBLIC_ANALYTICS_ENABLED`

## Current Decision Status

Environment variable names are defined for the first website, Supabase lead capture, Resend email notifications, and optional spam protection. Real values are not stored in git.
