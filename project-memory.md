# Eventnexus Project Memory

This file stores stable context and decisions for future agents.

## Project Identity

- Project name: Eventnexus.eu
- Primary domain: `https://eventnexus.eu`
- Business purpose: company website and future service-platform hub
- Core offer: turnkey digital solutions using modern AI-assisted workflows
- Services include: websites, service platforms, frontend, backend, payments, automation, deployment, and maintenance
- Example previous work: `rootwise.site`

## External Services

### Supabase

- Project name: `Eventnexus.eu`
- Project ID: `yzsoczlghgcqitevamfo`
- Region: `eu-north-1` / North EU, Stockholm
- Current intended use: structured project leads, simple contact messages, admin review data, and future customer portal features
- First implementation rule: use server-side insertion through Astro API routes or Cloudflare Pages Functions; do not expose service-role keys to the browser
- Connection status: connected via `@supabase/supabase-js` in server-side Astro API routes
- Secrets: not stored in this repository

### Domain

- Domain: `eventnexus.eu`
- Ownership: owned by the project creator
- Current state: currently connected to another service that is down
- DNS migration rule: do not move production DNS until the new deployment is verified

### GitHub

- Repository: `https://github.com/pikkst/Eventnexus.eu`
- Purpose: source control and Cloudflare deployment connection

### Cloudflare

- Intended use: Cloudflare Pages hosting and deployment through GitHub
- Deployment target decision: Cloudflare Pages connected to the GitHub repository
- Production branch: `main`
- Build command: `npm run build`
- Build output directory: `dist`
- Current state: Astro Cloudflare adapter configured with `@astrojs/cloudflare` for on-demand API routes; Pages project connection pending

### Analytics

- Analytics provider decision: use Cloudflare Web Analytics for v1 (privacy-first, no cookies).
- Beacon token: configured via `PUBLIC_ANALYTICS_ID`
- Script: `https://static.cloudflareinsights.com/beacon.min.js` injected only after user consent.
- Consent: managed client-side with `localStorage` key `analytics-consent` (`granted` or `denied`); no request is sent before affirmative consent.
- Data collected: page views, referrers, countries, devices, and basic path data only; never lead or form field data.
- Implementation rule: `Analytics.astro` is the single source of truth for beacon injection; it checks `localStorage`, guards against duplicate `script[data-cf-beacon]` elements, and listens for `analytics-consent-changed` events. `PrivacyConsent.astro` renders the banner and manages `localStorage` only; it does not inject analytics.
- Consent revocation: footer "Privacy settings" button clears `analytics-consent` and reloads the page so the banner reappears.
- Environment variables: `PUBLIC_ANALYTICS_ID` (beacon token), `PUBLIC_ANALYTICS_ENABLED` (optional toggle, defaults to `true`).
- Data rules: collect only page views, referrers, countries, devices, and basic path data; never attach lead or form field data.
- Retention: analytics data follows Cloudflare's retention policy; lead retention is up to 3 years or until deletion request; application logs up to 1 year; Resend webhook events up to 1 year.
- Cleanup: `scripts/cleanup-webhook-events.ts` and `scripts/cleanup-leads.ts` run server-side deletion via `SUPABASE_SERVICE_ROLE_KEY`; npm scripts `npm run cleanup:webhook-events` and `npm run cleanup:leads` are available. Cloudflare runtime logs follow Cloudflare's own retention and are not directly cleanupable via repository scripts.

### SEO And Crawlers

- Primary domain: `https://eventnexus.eu`
- Sitemap: `public/sitemap.txt` contains plain-text URLs for all canonical locale pages.
- robots.txt: `public/robots.txt` allows all standard and AI search crawlers; disallows `/api/` and webhook paths.
- Files are static and copied as-is by Astro; no build step needed.

### Resend

- Intended use: lead/contact notification emails
- Environment variables: `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `LEAD_NOTIFICATION_EMAIL`, `RESEND_WEBHOOK_SECRET`
- Current state: configured; `src/lib/resend/server.ts` sends notification emails after successful Supabase lead insertion; email failures are logged and do not block successful lead storage
- Webhook endpoint: `POST /api/webhooks/resend` verifies Resend HMAC signature and logs email event type
- Sender email: `admin@eventnexus.eu`
- Secrets: not stored in this repository

## Current Decisions

- Start with documentation and workflow foundation before application code.
- Keep the first website professional, direct, and service-focused.
- The first public website exists to present Eventnexus as an affordable turnkey web-platform builder and convert visitors into qualified project leads through a structured idea-intake form.
- The primary audience is broad: individuals, founders, small businesses, medium-sized companies, large organizations, service companies, and teams that need custom platforms or digital workflows.
- Core services cover the full path from idea to turnkey launch: discovery, planning, UX, frontend, backend, databases, authentication, admin dashboards, payments, integrations, automations, AI-assisted workflows, deployment, domain setup, maintenance, and future improvements.
- Initial proof points include `rootwise.site`, `rootwise`, `rootwisePRO`, `LeadScout-Pro-AI`, `AetherForecast-AI`, `Studio`, `OmniAgent`, `EventNexus`, and `EventNexus_Live_Map`; public claims should stay careful until each example is reviewed.
- First homepage copy direction: lead with "Eventnexus builds your idea into a working web platform" and guide visitors toward a structured project request.
- First services page copy direction: explain turnkey delivery in detail, with service categories for discovery, websites, platforms, frontend, backend, payments, integrations, AI-assisted workflows, deployment, launch, and maintenance.
- First lead-capture direction: use a multi-step structured project request form that qualifies contact identity, project type, idea description, features, technical needs, timeline, budget, integrations, and submission consent.
- Frontend framework decision: use Astro with TypeScript for the first public website, static-first, with React islands only if the intake flow needs richer interactivity.
- Styling/design system decision: use Tailwind CSS with project-owned CSS variable tokens and lean Astro components; avoid heavy prebuilt UI frameworks for the first version.
- Cloudflare deployment target decision: use Cloudflare Pages connected to GitHub, production branch `main`, build command `npm run build`, output directory `dist`; do not move `eventnexus.eu` DNS until the Pages deployment is verified.
- Supabase usage decision: use Supabase first for `project_leads`, optional `contact_messages`, lead statuses, and later admin review data; full customer portal features remain future scope.
- Environment variable names are defined in `environment-variables.md` and `.env.example`; real values must stay in local `.env` files or Cloudflare Pages environment variables, never in git.
- Email provider decision: use Resend for future lead/contact notification emails.
- Security rule decision: only `PUBLIC_*` variables may be treated as browser-visible; service-role keys, Resend keys, Turnstile secrets, Cloudflare tokens, lead data, and customer data must stay server-side/private and out of git.
- Local development setup is documented in `local-development.md`; current repo is documentation-first and the next phase creates the Astro/Tailwind scaffold.
- Use GitHub as the source of truth for code.
- Use Cloudflare for deployment when the application scaffold is ready.
- Connect Supabase only when a real backend feature is defined.
- Lead submissions flow through `src/pages/api/submit-lead.ts`, which validates payloads, enforces abuse protection (Turnstile verification, rate limiting, request size guard, field allowlists, honeypot, minimum completion time, duplicate suppression), and inserts into Supabase using `SUPABASE_SERVICE_ROLE_KEY` server-side.
- Add `src/lib/supabase/server.ts` for server-only Supabase client creation.
- Cloudflare adapter `@astrojs/cloudflare` is configured to support on-demand API routes during static build.
- Tailwind configuration must live at repo root as `tailwind.config.mjs` with `content` paths and project token colors.
- `@astrojs/tailwind` integration must use explicit `configFile: './tailwind.config.mjs'` and `applyBaseStyles: false`; `@tailwind` directives belong in `src/styles/global.css`, which is imported by `BaseLayout.astro`.
- Do not place duplicate `@tailwind` directives in both `global.css` and inline `<style is:global>` blocks; that breaks PostCSS processing.
- Internationalization decision: support English (en), Russian (ru), German (de), Finnish (fi), and Estonian (et) for all public-facing content, form fields, buttons, and navigation labels. Translation data lives in `src/i18n/translations.ts` as a `Record<Language, TranslationKeys>`; `src/i18n/index.ts` exports `getTranslations(locale)`, `languages`, and `defaultLanguage`. Language switcher component is `src/components/LanguageSwitcher.astro`. Locale-aware routing uses dynamic `src/pages/[locale]/` pages with a root `src/pages/index.astro` redirect based on detected language. Default language is English. Non-English locales currently fall back to English via `deepMerge` for missing keys.
- Admin workspace decision: create a secure internal workspace first with authenticated admin access, a project board, project detail pages, and a simple status workflow before opening any client-facing portal features. Admin dashboard planning is documented in `admin-operations.md`.
- Admin auth approach: use Supabase Auth with email/password or magic link; protect `/admin/*` with Astro middleware; set HTTP-only session cookies; verify admin role server-side before allowing access; disable public sign-ups for the admin workspace.
- Admin role model: `admin` role for Phase 4A; roles are stored in a `profiles` table with RLS enabled; server-side code validates role before any admin route access.
- Admin protected routes: all `/admin/*` paths are protected by middleware and API route guards; no secret or lead data is exposed in client-side code.
- Project board layout: desktop uses a table with project title, lead name, project type, status, timeline, budget range, created and updated dates; mobile uses stacked cards; filters by status, project type, timeline, budget, and date range.
- Project lifecycle states: `new`, `reviewed`, `accepted`, `in_progress`, `awaiting_client_input`, `delivered`, `completed`, `blocked`, `on_hold`, `archived`, `rejected`; explicit transition rules govern valid state changes; every transition records admin user and timestamp.
- Client communication flow: email-based communication triggered from the admin workspace; messages stored server-side in `project_messages` table before sending; Resend used for delivery; standard templates defined for acknowledgment, clarification request, proposal sent, status update, and delivery notification.
- Messaging security: lead email addresses are never exposed in client responses; message content is not logged in full in production; messaging API requires admin authentication.
- Freelancer marketplace safeguards: milestone-based work with client approval checkpoints, evidence of delivery, escrow-style payment release, dispute workflow, audit log, client limits, and freelancer vetting; marketplace is not implemented in Phase 4A but safeguards are documented for future phases.

## Admin Auth Decisions

- Admin auth uses Supabase Auth with email/password and magic link; email sign-ups are disabled so only manually created or invited users can access admin accounts
- Admin role storage: primary source of truth is the `profiles` table with `id` (UUID FK to `auth.users(id)` ON DELETE CASCADE), `role`, `created_at`, `updated_at`; optional `admin_users` table also exists but is not required for Phase 4A
- Initial admin user must be created manually in the Supabase dashboard and linked to a `profiles` row with `role = 'admin'`
- For the internal admin-only v1, public and authenticated database clients have no direct profile or optional admin membership table access, even if the caller holds an admin JWT. The server verifies Supabase Auth and uses its service-role profile lookup. The forward ADM-002 migration removes stale recursive policies and browser-callable legacy role RPC access without changing existing Auth users or role values. Trusted service role/table owner controls role changes; self-service profile management is future portal scope.
- The profile baseline remains immutable in `supabase/migrations/202508120001_create_profiles.sql`; the forward server-only access correction is in `20261222164722_adm002_server_only_admin_profiles.sql`. CI uses `supabase/tests/profiles_rls_test.sql` and the existing lead/project/message SQL fixtures.
- Supabase CLI project structure is initialized with `supabase init`; local database managed via `supabase db reset`; remote project linked with `supabase link --project-ref yzsoczlghgcqitevamfo`; migrations deployed with `supabase db push`; old manual schema files (`supabase/*-schema.sql`) were replaced by versioned migrations under `supabase/migrations/`
- CI verifies migrations and RLS tests from a clean database using `supabase db reset` and `supabase db query --file`
- Production changes are applied through documented migration commands, not copy-paste SQL; previously applied migrations are never edited in place; fixes use new forward migrations
- Server-side code must use `SUPABASE_SERVICE_ROLE_KEY` for admin data operations that bypass RLS; never expose service-role keys to the browser
- The historical admin RLS migration is superseded by the forward server-only reconciliation. Do not replay baseline SQL in production; verify actual schema and migration aliases first.
- Admin auth session helper lives at `src/lib/auth/session.ts`; it verifies Supabase Auth access tokens from HTTP-only cookies, refreshes expired tokens using refresh-token cookies, and checks the `profiles.role` via service-role client before granting admin access
- Astro middleware at `src/middleware.ts` protects all `/admin/*` routes; it redirects unauthenticated requests to `/admin/login`, allows authenticated admins through, and refreshes session cookies when tokens are near expiry
- Admin login page is `src/pages/admin/login.astro` (server-rendered, not prerendered); it posts credentials to `/api/admin/auth/login` and sets HTTP-only `sb-access-token` and `sb-refresh-token` cookies on success
- Admin API routes: `POST /api/admin/auth/login` validates credentials and admin role, `POST /api/admin/auth/logout` clears session cookies, `GET /api/admin/auth/me` returns the current admin session or `authenticated: false`
- ADM-003 production role-boundary acceptance passed on 23 Dec 2026: a real owner-approved disposable authenticated identity received 403 on protected admin pages/API and no admin session; the test identity was signed out and removed, and the original admin still opened the synthetic project. Public signup remains disabled. See `task.md` for the acceptance record.
- Initial admin seed documentation lives at `supabase/seed-admin.md`; local development uses `npm run seed:local-admin` with `LOCAL_ADMIN_EMAIL` and `LOCAL_ADMIN_PASSWORD` from `.env.test`; `scripts/seed-local-admin.ts` includes a safety check and refuses to run if `SUPABASE_URL` is not a localhost/127.0.0.1 address; hosted provisioning uses the Dashboard SQL Editor flow described in `supabase/seed-admin.md`
- Cookie options: `path=/`, `httpOnly=true`, `secure=true`, `sameSite=lax`; access-token max-age matches Supabase session expiry, refresh-token max-age is 30 days

## Open Decisions

- ADM-006 #106 manual record migration was owner-approved and applied on green main 1876d3b on 23 Dec; production ledger alias 20261223164831 corresponds to repository 20261223152000. RLS and restricted grants verified, prior project/messages unchanged. The manual-only feature was enabled with one approved production redeploy (a8593e1b); the actual earlier internal reply was saved exactly once through the authenticated UI. One matching new manual record and three unchanged outgoing records verified; no email sent. Do not replay migration or send mail. The separate local SMTP-envelope simulation passed six synthetic handler decisions. The follow-up local durable-sink proof uses exact-envelope/raw-byte fingerprints, an isolated SQLite-backed Durable Object and synthetic-only attestations; 17 synthetic invocations verify rejection, atomic concurrent replay, rollback, lost acknowledgement and persistence across runtime restart. Neither proof establishes actual SMTP redelivery and byte normalization, production sender authentication, operational routing isolation or production retention/access control. No deployable Worker or provider configuration was added. Keep automated inbound and customer-send off, and do not treat MIME headers or local synthetic attestations as trusted sender evidence. No DNS or provider changes.

- ADM-006 direct-MX acceptance plan: Cloudflare's documented first ordered Authentication-Results field is usable only inside a verified direct receiving-MX trust boundary, not from arbitrary MIME headers or local synthetic provenance. DMARC establishes domain use, never mailbox/person identity; no automatic authorization or project association follows. Exact raw-byte hash is an integrity/exact replay proof, not a production redelivery key; Message-ID is only a recipient-scoped possible duplicate signal. The [direct-MX acceptance runbook](adm006-direct-mx-acceptance.md) documents the offline gate and separate operational prerequisites. Preserve the existing apex mail and receipt configuration; neither a dedicated subdomain nor a separate apex routing alternative is approved or proven. Keep automated inbound and customer-send off.

- The ADM-006 direct-MX test fixture is an intentionally restricted, non-exported Node test-local parser; 55/55 local decisions passed with strict ordered-header and bounded-buffer checks. Synthetic provenance and a synthetic domain candidate are not real authentication. The fixture cannot be wired into a live Worker without a separate reviewed production parser, genuine direct-MX path and operational acceptance; keep current gates off.

- ADM-006 local one-message smoke lifecycle fixture checks bounded streams and stores only an atomic terminal metadata marker, never raw message or identity data, with fixed test admission deadline and simulated alarm cleanup. It is not a production retry/authentication adapter. Provider routing analytics retain metadata for a documented 31-day window and SQLite point-in-time recovery can retain historical stored data for 30 days; do not claim immediate provider erasure on logical cleanup. Keep the separately approved isolated DNS/Worker/one-message operational smoke gates in the direct-MX runbook.

- Manual incoming reply fallback: optional ADM-006 project-scoped administrator attestation is stored separately from outgoing drafts and receipt records. It never authenticates the original sender, calls Resend, or marks delivery. The original source must be inspected by the administrator. The shared-account full-access receiving credential is not authorized: Resend documents domain scoping only for sending access. Automated inbound remains off pending proven envelope isolation. Production migration and opt-in setting are separate approval gates.

- ADM-006 production receipt-only mode is active as of 23 Dec 2026 on exact main 9278128 (Cloudflare deployment ffbe50e9). The Resend endpoint subscribes to five delivery outcomes only; negative signature checks passed. Do not equate Resend acceptance with delivery, retry historic accepted messages, or enable customer mail/inbound review on this evidence alone. On exact main 09d9b3e, one owner-approved internal send delivered to Gmail and the matching signed receipt was verified in the database and admin history; production was redeployed with test mode false (ed8105a1). The test must not be repeated. Inbound recipient isolation is a separate open gate, and customer delivery stays disabled. For rollback, disable the provider endpoint before turning receipt mode off. See `task.md` for evidence.

- ADM-005 project tracking updates use their own optimistic revision and an admin-only RPC, separate from lifecycle status. Internal tracking fields are not sent to clients; assignment must refer to an existing administrator; no email is sent. Production applied the exact #99 tracking migration once (ledger alias 20261222230004) and the approved temporary next-action edit/restore passed via the live admin form; never replay the migration. ADM-005 and ADM-007 are complete for internal v1; ADM-006 mail activation is separate.

- `project_leads` schema and RLS policies are defined in `supabase/migrations/202508120003_create_project_leads.sql`; direct anon and authenticated INSERT policies have been removed to block bypass of server-side validation; all writes go through `/api/submit-lead` with Turnstile verification, rate limiting, request size guard, field allowlists, honeypot, minimum completion time, duplicate suppression, and structured server-side logging; SELECT/UPDATE/DELETE remain deny-all for anon and authenticated roles; database tests in `supabase/tests/test_08_anon_cannot_read_leads.sql` through `test_12_auth_cannot_delete_leads.sql` cover all roles and operations
- Admin auth tables and Supabase Auth configuration are implemented in the repository; live Supabase email/password and magic-link Auth settings, public sign-up policy, and at least one real admin user linked to a `profiles` row with `role = 'admin'` still require external verification.
- Admin operations foundation planning is complete and documented in `admin-operations.md`; ready for implementation.
- Admin dashboard MVP direction: create a secure internal workspace first with authenticated admin access, a project board, project detail pages, and a simple status workflow before opening any client-facing portal features.
- Planned admin capabilities for v1: secure sign-in, project list and filtering, status tracking, internal notes, direct messaging to clients, and explicit handoff states for active work.
- Future platform direction: add a client portal so real clients can log in, view their project progress, and send direct messages to the admin team; later extend into a freelancer marketplace where clients can publish projects, freelancers can bid or accept work, and payments are released only after delivery is approved.
- Freelancer marketplace design rule: the system must include clear milestones, approval checkpoints, evidence of delivery, and dispute-safe payment logic before any real money movement is introduced.

- ADM-006 rootwise.site preflight, 24 Dec 2026: owner confirmed the separate apex is unused for mail and permitted necessary isolated test configuration changes. Authoritative public DNS showed no MX or apex SPF; website/verification records must remain unchanged. The account-level routing status, catch-all, plan and DNS preview are still unverified because dashboard sign-in and CLI authorization are unavailable. #110 main CI 51471139538 passed. No provider, DNS, production data or mail changes. Keep the separately bounded operational gates and existing production mail unchanged.

- ADM-006 isolated smoke Worker: a separate inert-by-default configuration under scripts/proofs/direct-mx-smoke stores only a singleton terminal metadata candidate in its private SQLite namespace, never raw message data or any identity. It has no public HTTP or outgoing message path and does not alter the application deployment. Strict local synthetic tests are separate from real SMTP and route acceptance.

- PAY-001 owner selected project-based accounting and invoices on 24 Dec 2026. First slice is internal draft/accepted quote and external invoice/verified settlement tracking; no automatic collection, accounting-provider selection, live invoice, tax assumption or customer portal is authorized.
- PAY-001 private quote draft schema is a bounded internal-draft candidate only. Service role may read but cannot directly mutate the private table; the private definer writer rechecks admin and locks the project, with a service-only public invoker wrapper. No runtime use, acceptance, invoice, or money movement. Production retention and cleanup compatibility must be approved before activation.

- ADM-009 attention dashboard extension: use existing ADM-005 follow-up dates as Tallinn civil dates, separate overdue from today and the next seven days, exclude closed projects, and show bounded earliest rows with explicit overflow and unavailable states. Current administrator-only read boundary, project management first and inquiries second, recent work panels unchanged. #125 merged after green PR CI 51867677103; exact main ee22b7fc97 and main CI 51871074808 passed. Production verification remains pending; no new schema or side effects.

- ADM-004.1 merged #126: dashboard follow-up buckets link to the same existing paginated project board with overdue/upcoming filters. Share Tallinn calendar and active status validation; preserve ordinary project-board filtering/ordering and existing bounded pagination; no new schema, writes, contact fields or mail. Exact PR CI 51874639265 passed; merged main 2e496dcc925d6023be9af439d9abc343ec329848, main CI 51881301390 subsequently passed; production acceptance remains pending.

- ADM-004.2 merged #127: existing secure inbox lists 25+1 bounded newest-first rows per page, keeps exact request-ID lookup independent, and preserves dashboard five-row preview and inquiry detail links. Minimal existing projection and verified administrator access; no contact data expansion, mail dependency, new schema, writes or automatic conversion. Corrected PR CI 51891158817 and exact merged main 86dbb0ee7c8b2524f55f65481630ea78cc51f448 CI 51903835501 passed; 325 default +88 opt-in browser, 24 migrations, 26 pure checks and actual disposable DB proofs. Canonical built Playwright explicitly selects the Worker fixture, with desktop pointer and mobile touch checks. Live acceptance pending.

- ADM-004.3 next local candidate: original inquiry status is distinct from the project association. One bounded read-only project ID/lead ID batch for current visible rows; direct linked project GET, known unlinked retains deliberate existing idempotent create/open path, unknown read suppresses action without hiding inquiry. No new schema, write, project lifecycle mutation, contact fields or mail; dashboard preview unchanged. Local 50/50 canonical built/SDK and 22/22 existing creation/dashboard cases passed on exact main 86dbb0ee; real desktop/Pixel 5 tap and no-write assertions; exact hosted and live acceptance pending.

- ADM-006 current isolated routing checkpoint supersedes earlier preflight-only notes: #111 main CI 51489546260 passed. The owner-approved separate rootwise.site test received terminal SMTP 550 5.1.1 on its single authorized message. Domain routing was subsequently shown enabled, but the exact test rule and catch-all remained disabled; no second test, automated inbound activation or successful recipient/authentication evidence. Keep current EventNexus apex mail and Reply-To unchanged; further live tests require separate authorization.

- PAY-001 #124 exact main `2272cf8105a0eac43dd03847f42bb1b92f6f9d26` canonical CI 51826054774 passed. Dedicated history-preserving atomic release planner is verified in isolated CI; real production database still has no billing schema. Production restricted direct connection remains unverified; encrypted backup tooling was proven with synthetic data, but no production backup or isolated real-data recovery exists. Keep all production billing activation gates off and require separate authorization; inbound reply isolation remains its own unresolved gate.

## Quality Bar

The project should feel like a capable company building serious systems, not a generic AI landing page. Content, design, and engineering choices should support trust, clarity, and practical delivery.

## CI And Testing

- GitHub Actions workflow runs on pull requests and pushes to `main`
- Workflow jobs: format check, lint, type check (`astro check`), build, Supabase migration verification (fresh local database with `supabase db reset` and RLS tests), and Playwright E2E tests
- Playwright tests run against production-like built output via `playwright.build.config.ts` using `serve`
- Playwright config includes both `chromium` (desktop) and `chromium-mobile` projects
- Tests cover mobile navigation, anti-bot protections, invalid input, rate limiting, oversized requests, webhook signature validation, expiry, and duplicate delivery
- Analytics tests run separately via `playwright.analytics.config.ts` against pre-built analytics-enabled/disabled outputs
