# Eventnexus Task Plan

This document tracks the project from a near-zero starting point into a deployable company website and future service platform.

## Task Writing Standard

All tasks in this document should be written as specific, outcome-focused tickets rather than broad activity notes. Every task should include:

- Description
- User Story
- Acceptance Criteria
- Definition of Done
- EST, RT, and QA fields

This structure should be used for every new task going forward so that each item is clear, testable, and implementation-ready.

## Audited Current Status - 2026-08-12

This status was audited against the actual `main` branch implementation, versioned Supabase migrations, tests, CI configuration, and repository structure. A checked task should mean the implementation is actually present and its repository-verifiable completion criteria are satisfied, not only that a PR or planning document exists.

### Verified complete in the repository

- Phases 0-3 are implemented.
- Phase 4 is implemented except payment-provider planning.
- ADM-002.1, ADM-002.2, ADM-002.3, and ADM-002.4 are implemented and covered by migrations/tests or application code.
- Supabase schema management uses ordered versioned migrations under `supabase/migrations/`, and CI applies them to a clean database and runs RLS tests.
- Resend webhook verification, replay/idempotency protection, localized form submission coverage, privacy pages, consent-aware analytics behavior, retention cleanup scripts, and production-like Playwright coverage are present.
- Phase 7 localization is implemented for EN, RU, DE, FI, and ET.

### Partial or requires external verification

- ADM-003 auth helpers and middleware are implemented; operational role verification remains open.
- ADM-007 is verified in a clean CI database; production migration acceptance remains open.
- **ADM-002 is PARTIAL.** The repository contains the `profiles` and `admin_users` migrations, RLS policies, role-management functions, and tests. However, its Definition of Done also requires live Supabase Auth configuration and at least one real admin user. Those operational requirements cannot be proven from the repository and must be verified in Supabase before ADM-002 is marked complete.
- Phase 5 deployment is represented by the live project and repository deployment configuration, but Cloudflare dashboard-only settings cannot be fully verified from GitHub alone.

### Not implemented

- Payment-provider planning in Phase 4.
- ADM-004 admin project board.
- ADM-005 admin project detail and status management.
- ADM-006 admin client messaging UI/API.
- ADM-008 admin smoke tests and status-transition tests.

### Ongoing rather than one-time complete

- Use this file as the EventNexus work queue. Read it before choosing the next item and update the matching entry and verification state in each EventNexus PR. Keep local, CI and production verification distinct.

- `project-memory.md` maintenance remains an ongoing project hygiene task and should stay unchecked.

## Continuation Review - 2026-12-19

- [x] Implement the public intake error and request-reference contract ([#48](https://github.com/pikkst/Eventnexus.eu/issues/48)). Preserve a saved request if the notification fails.
- [x] Verify production intake end to end (20 Dec 2026): One marked test request was accepted by the form, saved as a new lead, visible by the same ID in the signed-in inbox, and delivered to the authorized Gmail inbox through Resend. No live customer information is recorded here.
- [x] Ship a read-only inquiry detail view ([PR #71](https://github.com/pikkst/Eventnexus.eu/pull/71)). Verified in production on 20 Dec 2026 using the existing marked lead: its title opened the matching detail view with the project brief, budget and timeline. No test submission or notification was repeated.
- [x] Finish ADM-003 verification: isolated fixtures and production checks for anonymous, authenticated non-admin and existing admin access passed on 23 Dec 2026; see ADM-003 acceptance below.
- [x] Verify [PR #65](https://github.com/pikkst/Eventnexus.eu/pull/65) against a clean test database without production credentials. The [main CI](https://github.com/pikkst/Eventnexus.eu/actions/runs/50513514459) applied the migrations and ran the admin schema and role checks. This does not confirm a production migration.
- [ ] Continue ADM-004 to ADM-006 and ADM-008 once the admin schema and role checks are green. An admin sign-in screen is not evidence that the project board exists.

## Phase 0 - Foundation

- [x] Capture initial project context in `info.txt`.
- [x] Create a structured task plan.
- [x] Create an agent workflow document.
- [x] Create an agent rules document.
- [x] Create stable project memory.
- [x] Initialize local git repository.
- [x] Create GitHub repository.
- [x] Push the foundation files to GitHub.

## Phase 1 - Product Definition

- [x] Define the exact purpose of the first public website.
- [x] Define the primary audience:
  - individuals with platform or SaaS ideas
  - solo founders and early-stage project creators
  - small, medium, and large companies
  - service companies
  - teams needing custom platforms, portals, automations, or internal tools
- [x] Define core services:
  - idea discovery and project structuring
  - company websites and landing pages
  - SaaS-style platforms, portals, and service platforms
  - frontend and backend development
  - databases, authentication, and admin dashboards
  - payment integrations and checkout flows
  - integrations, automations, and AI-assisted workflows
  - deployment, domain setup, launch, maintenance, and future improvements
- [x] Define proof points, including `rootwise.site`.
- [x] Draft homepage copy.
- [x] Draft service-page copy.
- [x] Draft contact/lead-capture flow.

## Phase 2 - Technical Architecture

- [x] Choose frontend framework.
- [x] Choose styling/design system approach.
- [x] Define Cloudflare deployment target.
- [x] Define Supabase usage:
  - contact forms
  - leads
  - admin data
  - future customer portal
- [x] Define environment variables.
- [x] Define security rules for secrets and public configuration.
- [x] Create local development setup instructions.

## Phase 3 - Website Build

- [x] Create first application scaffold.
- [x] Fix global.css not working.
- [x] Implement homepage.
- [x] Implement legal/footer basics.
- [x] Implement responsive layout.
- [x] Implement services section.
- [x] Implement proof/work section.
- [x] Feature Krunditark on the homepage and work page in all five locales.
- [x] Implement contact flow.
- [x] Add analytics plan if needed.
- [x] Add Google Analytics (GA4) with Measurement ID G-S8SSSCPTG9.
- [x] Verify mobile and desktop layouts.

## Phase 4 - Backend And Integrations

- [x] Connect Supabase when a concrete data need exists.
- [x] Add lead capture table and policies.
- [x] Add server-side validation for form submissions.
- [x] Add email notification workflow if needed.
- [x] Fix project request submission 500 error.
- [ ] Add payment-provider planning for future service products.
  - **PAY-001 planning proposal (24 Dec 2026):** [First service payment planning](pay001-service-payment-planning.md) compares negotiated invoice/bank transfer, Stripe Checkout and Stripe Invoicing, with current published Estonia rates, a separate quote/payment/fulfillment contract and acceptance gates. Owner selected project-based invoice accounting on 24 Dec. Exact quote terms/tax treatment and production approval remain pending; no invoice issuance or provider activation. Synthetic offline project invoice accounting proof passed 12 focused tests; the next implementation slice needs private durable schema, real evidence confirmation, refund/credit-note decisions and admin UI tests.
  - **PAY-001 private quote draft slice (24 Dec 2026):** added an isolated private SQL schema with append-only EUR draft versions, exact project/inquiry binding, admin role recheck, monotonic expected version, and replay protection. No acceptance, issuance, actual invoice, settlement or app endpoint. The 18 exact main migration blobs plus this candidate and the rollback fixture passed in isolated PGlite 0.6.4 (PostgreSQL 19, simulated Supabase auth roles); the exact merged main [CI 51537349456](https://github.com/pikkst/Eventnexus.eu/actions/runs/51537349456) passed all three jobs. Before activation, quote-linked expiry/manual deletion and concurrent multi-session acceptance remain separate gates; the restrictive foreign keys intentionally prevent silent history loss. Next: protected admin draft interface and read RPC, then agreed quote/terms and invoice history.
  - **PAY-001 cleanup compatibility guard (24 Dec 2026):** The old single DELETE of expired leads rolls back the whole batch when one lead has an internal quote draft. Merged [#114](https://github.com/pikkst/Eventnexus.eu/pull/114) preserves both quote FK RESTRICT links and immutable history, uses a service-role-only security-invoker bounded cleanup RPC (100 candidates per batch, at most 100 calls, busy rows deferred), rechecks the lead/project association and absence of quotes under locks, and returns aggregate counts only. Unquoted lead expiry retains the existing cutoff and cascade semantics; quote-linked expired rows are held for explicit review, never silently deleted or called complete. The operational script returns nonzero for held or still-eligible rows and on unknown RPC outcomes; no fallback to the legacy DELETE. Native PostgreSQL 17.12 single-user and independent PGlite 0.6.4 applied all 19 verified base migrations plus the candidate and passed the original quote ACL/replay and new rollback fixture (zero residual leads or drafts); six batch-runner tests passed. The three-scenario multi-session fixture was not run locally because the isolated sandbox disallows Unix sockets; the exact merged main [CI 51632937904](https://github.com/pikkst/Eventnexus.eu/actions/runs/51632937904) at `c75cc85eb579e9cc22ca7245611648607814fe12` passed all three jobs, including the actual concurrent lead cleanup and quote protection step. The production quote table/writer are absent at the read-only checkpoint; no pg_cron/schedule established. No production migration, cleanup execution, customer data or mail. This partial-progress safeguard does NOT meet the stated expiry or manual deletion policy for quote-linked leads. Before any draft activation, review and approve a controlled unissued-draft redaction/purge policy and verify its concurrency, retention and deletion acceptance; keep future accepted/issued financial evidence on separate immutable, accountant-approved retention. No UI, quote acceptance, invoice or payment activation in this slice.
  - **PAY-001 offline quote read-preview proof (24 Dec 2026):** Prepared on exact #114 candidate `b8e99c316ae918f3e39ca0b45067ea690275b938`, verified and reapplied unchanged proof files to merged main `c75cc85eb579e9cc22ca7245611648607814fe12`; predecessor main [CI 51632937904](https://github.com/pikkst/Eventnexus.eu/actions/runs/51632937904) passed all three jobs including actual concurrency. On 24 Dec the owner approved offline implementation/testing of full purge of legitimately expired/approved-deletion, never-issued/unaccepted, no-hold draft versions with issued evidence separate. Specific retention duration, case issuance, documented exceptions/rights handling and live operation remain separate approvals; old intent replay must be fenced by a new generation. `node --test scripts/proofs/pay001-quote-preview.local.test.mjs` verifies an offline synthetic-only projection and escaped read-only panel aligned with existing admin detail pattern: simulated verified actor and exact current project/lead/generation, bounded 10-version metadata, latest scope only, exact integer cents, private/no-store response, explicit unavailable/forbidden/not-found/empty. Eleven local unit tests passed on the candidate and were repeated on the exact current-main patch; regular CI quality gates run this dependency-free Node proof without installing extra browsers. `node scripts/proofs/pay001-quote-preview.browser.mjs [local chromium executable]` previously passed actual local Chromium at 390px on identical proof file blobs (long escaped text, no overflow/actions, restricted/forbidden states, offline zero requests). These are fixture-only proof functions, not a registered route, real authentication/database privileges, actual HTTP header enforcement, production flag or app integration; no DB migration, writer, actual client data, email, acceptance, invoice or payment. Before any real read/write, complete retention/purge and replay acceptance, verify coherent server-side projection/authentication in real PostgreSQL and full exact CI, and keep activation disabled pending approval. Merged [#115](https://github.com/pikkst/Eventnexus.eu/pull/115) main `e6f57dca7c28c83981a00b337ed1c315369b25f7`, [CI 51645174849](https://github.com/pikkst/Eventnexus.eu/actions/runs/51645174849) passed all three jobs including the offline read-preview proof and existing three-scenario lead cleanup concurrency.
  - **PAY-001 disposable generation-fenced purge proof (24 Dec 2026):** Owner authorized offline implementation/test of the unissued-draft purge direction, not actual deletion or accounting issuance. `supabase/tests/test_24_pay001_quote_purge_proof.sql` is one rollback-only DO statement, never a migration or route; requires explicit disposable session opt-in and empty project/lead/quote database. It creates private synthetic control/intent/classification/approval functions and tables inside a subtransaction and restores legacy ACLs on rollback. Fixture-only server-selected intent UUID binds live admin, exact project/lead, opaque generation, expected version and a short technical expiry. Legacy raw UUID writer is revoked only within the proof. Classification is unknown by default; missing/unknown, externally disclosed, accepted/issued or any documented hold (even overdue), wrong admin/lead/generation/cutoff, stale reviewed count/version or inconsistent association fails closed. Service role cannot create approvals or directly mutate proof state/drafts. Fixture-owner exact approval uses existing externally supplied expiry cutoff or a separately restricted manual deletion request. Atomic close/rotate clears lead binding, removes all eligible versions and associated intents/case tokens, deletes exact lead with existing project detach/manual-reply cascade, preserves project message and unrelated draft/separate synthetic issued-evidence sentinel; current project/lead rechecked under actor/project/lead/admission locks. Tests cover actual late-FK failure and injected rollback, stale/cross-actor/cross-binding/expired/unminted/modified/replayed intent, post-purge stale replay, deliberately initiated fresh-generation write, request fence and generic aggregate purge result. No new legal retention duration or claim of whole-subject erasure. All 20 exact main migration blobs and test22/23/24 passed on native PostgreSQL 17.12 single-user, and independent PGlite 0.6.4 (both simulated Supabase auth roles); zero residual leads/projects/drafts, proof schema absent and legacy ACL restored. Explicit opt-in denial verified natively and in PGlite; populated DB refusal and sentinel preservation verified in PGlite. The fixed local disposable Supabase test step uses sanitized PG env and opt-in. Merged [#116](https://github.com/pikkst/Eventnexus.eu/pull/116), exact main `1c15fb1c65cc7ac84dc2950199791c18b510f06b` [CI 51657736863](https://github.com/pikkst/Eventnexus.eu/actions/runs/51657736863) passed all three jobs including the rollback purge proof and prior cleanup concurrency. No production auth/HTTP/DB grants. Before actual migration or writer/read activation: decide exact duration/expiry basis and verified case/hold approval/review workflow, actor derivation from trusted server session, bounded intent cleanup/approval expiry, real concurrency (writer-first/purge-first/classification/role/reassociation), audit/case/backup/no-resurrection/recipient handling, residual project/mail privacy inventory, separate accountant-approved accepted/issued evidence. No active runtime route/mint/write, scheduler, deletion, mail, payment or production action.
  - **PAY-001 real disposable multi-session generation purge acceptance (24 Dec 2026):** Exact main `1c15fb1c65cc7ac84dc2950199791c18b510f06b` base. `supabase/tests/pay001_quote_purge_concurrency.py` reuses the unchanged #116 rollback proof DDL (exact test24 Git blob `f38ad93b18523849489fa9093e636dddaed723ab`) rather than copying the contract. It requires explicit disposable opt-in, fixed 127.0.0.1:54330 empty base provenance/sentinel and sanitized PG env; creates a unique runner-owned database from template0, simulates minimal auth schema against existing local roles, applies the exact 20 SHA-pinned migrations (review/update pin deliberately if source changes), and drops only that exact created DB after verifying its OID/owner, without FORCE. Audited migration sources have no cluster-global role/settings operations or external connector actions; base application schema/data/legacy ACLs stay unchanged. Actual native PostgreSQL 17.12 with official psql 17.12 passed six independent session interleavings, each verified actual `pg_blocking_pids` wait on designated holder: writer-first exact reviewed count/version stale and draft/replay preserved; purge-first pending/replayed intent stale, exact close and fresh-generation no resurrection; hold-first held even overdue; approval-revoke-first not approved; actor-revoke-first forbidden; reassociation-first stale and both leads/original draft untouched. Native explicit opt-in denial, populated-base refusal with sentinel preserved, intentional failure during an open writer transaction and exact database teardown also passed; zero temporary DBs remained, base/cluster-role sentinels unchanged. These are local native tests using simulated auth schema and fixture-owner classification/approval mutations under the same lock order, not actual authorization or customer rights processing. Initial [#117 CI 51668657518](https://github.com/pikkst/Eventnexus.eu/actions/runs/51668657518) was red only at the native loopback SQL endpoint sentinel: the actual host client was fixed to 127.0.0.1:54330, but Supabase Docker NAT reports the internal server address/port; all opt-in, empty database and legacy ACL sentinels were true and the preceding proofs passed. The corrected test-only guard preserves exact native 127.0.0.1:54330, otherwise requires explicit Docker-local CI opt-in, current repository config, exact running local Supabase database container name/project/workdir labels/official PG17 image, one IPv4 54330→5432 mapping (optional matching IPv6), exact default Docker network/assigned IPv4 matching SQL address and internal port 5432. Docker CLI uses explicit local Unix socket, empty config and sanitized environment; inspect requests selected fields only. An in-container read-only psql must observe the still-open host connection’s random application name and backend PID. All base CREATE/DROP and sentinel operations stay on that validated physical connection; new disposable database/session identity is rechecked through pg_stat_activity. 13 local simulated mapping/challenge tests passed (including remote/wrong/ambiguous/missing proof denials); the corrected native PG17.12 runner again passed all six actual lock waits, injected failure teardown and populated-base refusal. No Docker daemon was available in the cloud environment for the candidate-local test. Merged [#117](https://github.com/pikkst/Eventnexus.eu/pull/117), exact main `40350367e689ea9163722755850054e770518f0c` [CI 51679033996](https://github.com/pikkst/Eventnexus.eu/actions/runs/51679033996) passed all three jobs including actual hosted NAT challenge, 13 connection checks, six real lock waits and unchanged-base teardown; full local app CI was not run. Naming/labels follow [Supabase CLI 3.8.0 resource derivation](https://github.com/supabase/cli/blob/v3.8.0/apps/cli/src/command-internal/docker-ids.ts) and [container lifecycle](https://github.com/supabase/cli/blob/v3.8.0/apps/cli/src/command-internal/db-bootstrap/container-lifecycle.ts); see [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/). No new retention duration, runtime route/mint/write, migration, production delete, payment or mail. Before live use, still require real server actor derivation and coherent read, owner-reviewed case issuance/classification/hold approval/review, bounded intent cleanup/case expiry, audit/backup/no-resurrection/recipient policy and residual project/mail privacy inventory, separate accountant-approved accepted/issued evidence, explicit activation approval.

  - **PAY-001 server-bound read integration acceptance (25 Dec 2026):** Exact merged main `40350367e689ea9163722755850054e770518f0c` candidate. The existing actual `getAdminSession` resolver and Supabase SDK run against a synthetic loopback Auth/REST fixture, using explicit synthetic keys only and deriving the actor from the verified server identity rather than query/header/form input. The unregistered GET-only local response adapter shares the escaped quote-preview renderer, rejects malformed or extra data, refresh-token outcomes (real middleware must own cookie refresh), remote configuration and missing/revoked access; private/no-store, no-referrer, noindex and restrictive CSP on all responses. Actual production Auth/GoTrue, middleware refresh and a registered route are not tested or enabled. Separately, the existing uniquely named and guarded PostgreSQL concurrency runner executes the disposable private stable SQL read projection against actual PostgreSQL 17.12 and all 20 exact migrations. Its single statement snapshot rechecks the admin, derives current lead/generation, requires open admission and matching stored intent/version/actor on every historical row, denies missing/unknown/disclosed/accepted/issued classification or any hold even outside displayed history, exposes only latest scope and up to ten version/date/exact cents entries; no raw identity, private intent, older scope or actor ID. Real database acceptance tested denied/valid/over-limit reads, revocation, stale or absent admission/generation, wrong association, missing intent/classification and overdue hold; prior six real lock waits and exact isolated database teardown still pass. The local HTTP and native DB tests share the same explicit projection contract but are separate, not an actual deployed Auth-to-PostgREST integration. Role or association changes committed before the statement begins deny; a snapshot already authorized before a concurrent commit is not retrospectively revoked. Production gate remains closed: no exposed RPC, actual route/writer, real data, migration, deletion, mail, payment, invoice or new legal duration. Before real read, require approved durable generation/retention classification and case/hold controls, restricted server-only transport, actual authentication/authorization integration acceptance, owner-approved privacy review and explicit activation.

  - **PAY-001 durable, default-off internal quote project-detail read (25 Dec 2026):** Exact merged [#118](https://github.com/pikkst/Eventnexus.eu/pull/118) main `641c1d18d346e0b7f8efa7b3e758e8b78783cbd0` [CI 51690608065](https://github.com/pikkst/Eventnexus.eu/actions/runs/51690608065) passed all three jobs including prior disposable projection and 12 SDK/preview tests. This slice is deployable code but NOT activated: actual existing authenticated /admin/projects/:id SSR route adds a read-only internal quote section only if server-side `EVENTNEXUS_PROJECT_QUOTE_READ_ENABLED=true` (never with mock mode). Existing middleware owns session validation and refresh; the existing resolved project/lead and verified actor are the only RPC input. Additive private migration `20261225003000_pay001_private_quote_read_gate.sql` creates a second independent database gate seeded OFF, project/lead/generation admission and per-immutable-draft exact attestation/classification/hold state (RLS, no direct API or service-role control grants, no authorizer/backfill). Service-only invoker wrapper calls private stable SQL projection, rechecks live role, exact current lead and open generation, requires every historical draft attestation to match actor/version/binding and never-issued/unaccepted classification without hold; unknown/missing/disclosed/accepted/issued/held or inconsistent rows fail closed. Legacy draft writer compatibility unchanged; it cannot establish attestation, so any new unattested draft blocks the read instead of becoming visible. No write form or issued invoice, due amount, email, acceptance, payment or deletion route. Show latest scope and max 10 historical version/date/exact EUR amounts only; no raw identifiers or old scope; text escaped by Astro, existing no-store/noindex. Existing quote-linked cleanup hold remains, while admission-only expired lead cascades its control row without orphan data; no new retention duration or actual deletion policy. Local native PG17.12 candidate migration on cloned empty test cluster, previous test22/23/24, new rollback test25 and exact runner full 21 migration execution (first 20 pinned manifest unchanged plus exact new blob), all six prior real waits and coherent disposable projection passed with zero temporary databases and unchanged base/cluster-role/disabled new gate sentinels. SQL role/ACL/dual default-off, stale/detached binding, missing/mismatched attestation, every non-internal classification and overdue hold in old history, full 12→10, empty, legacy uncertified write, retention compatibility and missing disposable opt-in refusal tested. Local full Astro typecheck/build passed, previous focused 12 tests passed. Actual local SSR HTTP and real Chromium 149 at 390px Playwright route acceptance passed 4/4 (HTTP and mobile in each flag state) using only loopback synthetic Auth/REST, exact actor/lead body, malformed/error/forbidden/empty states, escaped long text, no overflow/actions or external browser origin; inherited cloud proxy settings removed for local fixture access. Hosted exact CI remains pending and is configured to verify both flag states. Actual real Auth-to-PostgREST boundary acceptance, durable generation-bound intent/write and explicit legacy raw-writer grant revocation, owner-reviewed case/classification/hold workflow, purge and legal/accountant retention/issued evidence decisions remain required before any operational activation. Test25 requires the existing explicit disposable session opt-in and runs inside the runner-owned database; it cannot be selected as an unrestricted direct cleanup. No production migration, flag, role, customer data or financial action performed.

  - **PAY-001 #119 test-only quote browser reliability correction (25 Dec 2026):** Exact reviewed Draft HEAD `17fad71dc3442d0be54dda77f4271a1cc60ef4e0`, [CI 51696413437](https://github.com/pikkst/Eventnexus.eu/actions/runs/51696413437) quality and Supabase jobs and the preceding default E2E step succeeded; only opt-in quote browser tests failed (both desktop and mobile, original ERR_ABORTED then 30-second test timeout at the serial `page.reload`, job 159807955013). The two opt-in SSR HTTP tests passed. Reproduced the exact untouched browser test locally with Chromium 149, one worker and the hosted 30-second test budget: same line 1080 reload timed out after navigation to the same URL. Earlier local 60-second allowance masked the cumulative duration of one positive navigation plus six reloads. No runtime, schema, ACL, migration, activation, hosted timeout or retry policy changed. Each of six rejected/empty states now has its own independently budgeted test: actual positive SSR HTTP followed by changed-state HTTP at the identical URL (verify fresh exact actor/project/lead RPC invocation and no cached/stale positive text or amount), then one fresh real desktop or mobile browser navigation, assert generic restriction/empty state, no stale scope or amount/actions, no service-secret exposure, no unexpected origin, private no-store/noindex. Keep the existing default-off and valid latest-scope 390px/desktop checks separately, with actual no-admin/member rejection and exact cents/escape. CI continues selecting both default and opt-in via the existing quote test title prefix, no skip or enlarged timeout for enabled cases. Corrected exact local Playwright 1.61.1 / Chromium headless 149.0.7827.0: default-off **4/4 PASS** (41.2s suite), opt-in **16/16 PASS** (5.0m suite) across desktop and 390px mobile with one worker, two retries configured and unchanged default 30-second test timeout; zero retries used. Local config mirrors hosted profile and test settings with isolated synthetic Astro/Auth/REST fixture, locally extracted headless binary, and inherited network proxies removed; no full built-output E2E claim. A supplemental pre-existing role-gate test with 12 serial requests entered its retry locally and was interrupted, not claimed locally passed; preceding hosted default E2E had passed. Corrected [#119](https://github.com/pikkst/Eventnexus.eu/pull/119) merged exact main `a25872b77e6cdf0dd90f06ac4009122bd50ff533`; [CI 51706099504](https://github.com/pikkst/Eventnexus.eu/actions/runs/51706099504) passed all three jobs, including 284 default E2E and 16 enabled quote E2E plus the database gates.
  - **PAY-001 durable generation-fenced writer candidate (25 Dec 2026):** Exact main `a25872b77e6cdf0dd90f06ac4009122bd50ff533`. Additive migration `20261225030500_pay001_generation_fenced_quote_writer.sql` leaves independent database write gate OFF and revokes actual legacy raw public/private function execution from the API roles including service_role. New service-only mint/save RPCs require both gates, current verified admin, exact project/lead/open admission, matching opaque generation and reviewed existing immutable history. One pending server-selected intent per project binds actor/lead/generation/expected version; five-minute **technical capability TTL**, not a legal retention duration. Equal mint retry preserves token; another actor cannot take the live slot. Save is atomic with a new unknown-disposition attestation and consumes the pending slot; exact same-token content replay within TTL succeeds without mutation, stale/changed/held/external/unknown-history new write denies. No historic backfill or automatic classification; old or unknown attestation does not authorize next version or actual read. No legal duration, issued evidence or customer erasure changed. Existing quote-linked cleanup holds remain; pending-only lead/project deletion cascades the pending control, no scheduler. Actual Astro admin project POST route defaults to 404 unless both server flags are literally enabled and mock mode off. Verified server session actor only, exact same Origin, strict bounded URL-encoded body and generic no-store response; no caller actor/generation, direct raw writer, write form or live activation. Local actual GoTrue v2.200.0 password authentication → existing Astro server authorization/SDK → PostgREST 16.8 → native PostgreSQL 17.12 integration passed with exclusively synthetic local accounts/data: DB-off, nonadmin, user JWT RPC denial, service JWT legacy raw denial, mint, atomic exact-cents/scope save, consumed slot, identical replay, altered-content conflict, unknown read denial, next-version denial, revoked admin and exact fixture cleanup/both gates OFF. Local Astro HTTP tests with isolated simulated Auth/REST passed 1/1 default-off and 11/11 enabled. Historical rollback fixtures and cleanup races now execute on the uniquely owned disposable DB before applying the intentional legacy ACL revocation; latest-version SQL fixture and durable writer interleavings execute after it, while prior purge proof DDL remains exact and unchanged. Native PostgreSQL 17.12 final exact runner passed all 22 migrations, historical rollback fixtures, 3 original cleanup concurrency cases, durable rollback test26 (including expired consumed replay and no historical self-certification), 10 durable writer concurrency cases (9 designated actual lock waits plus writer-first skipped busy lead), 6 prior purge lock waits and coherent prior read acceptance. Zero temporary databases remained, base/cluster-role sentinels unchanged. Full lint, Astro check (0 errors/warnings, one pre-existing hint), build and prior 12 focused Node read/preview tests passed. Merged [#120](https://github.com/pikkst/Eventnexus.eu/pull/120) exact main `9031ed151a381c7e840c0c33d982d522afaafd87`, [CI 51721309218](https://github.com/pikkst/Eventnexus.eu/actions/runs/51721309218) passed all three jobs, including actual hosted Supabase Docker database concurrency, 286 default E2E, 16 enabled read E2E and 22 enabled writer E2E. No production migration, runtime activation, live quote write, payment, invoice, mail or actual deletion. Remaining before operational use: owner-reviewed authoritative admission/classification/hold workflow (no self-certification), bounded expired intent cleanup, case approval and purge/backup/audit/recipient policy, legal/accountant retention and immutable issued evidence, clear admin UI states and explicit activation.
  - **PAY-001 default-off admin quote draft composer candidate (25 Dec 2026):** Initially tested on exact [#120](https://github.com/pikkst/Eventnexus.eu/pull/120) HEAD `623cc3cd74d2e2fd91b9d91bb7dbfce02a079126`; merged main `9031ed151a381c7e840c0c33d982d522afaafd87` has the identical full Git tree `5dc5c2c541e0a38a5318c76b3d597d76f6155ad0`, verified by public Git fetch. The exact nine-path reviewed candidate reapplied without conflict and all file bytes matched; this task.md alone reconciles the merged CI evidence. The eight other candidate blobs are unchanged. Actual existing admin project detail now offers a new or revised internal quote draft only with both server flags and coherent authorized read/current lead; unavailable history, including unknown review status, displays no composer and no hidden draft data. Explicit save, exact decimal EUR→integer cents (no rounding), bounded necessary scope, current version, existing registered fenced mint/save route. Client inputs are frozen in memory only; no capability in SSR, storage or URL, no automatic mint and no new token after ambiguous save; exact same-token/payload retry only. Previous rendered history cleared on any save attempt, since its prior read may be stale even with the response lost. Successful save explicitly awaits independent review; fields/capability cleared and no replacement auto-created. Navigation drops in-memory capability; no persisted resurrection. Unknown/disclosed/held admission remains fail closed in existing writer. Actual local Astro HTTP and Chromium 149 desktop/mobile (390px) with synthetic loopback Auth/REST: 2/2 default-off, individual read-only and write-only flag rejection 1/1 each, final exact 12/12 both-on (no concurrent edits, one worker, 30s test budget), including invalid fractional amount, true same-origin mint/save, lost first successful response followed by exact retry and no remint, held denial, unknown no-form, revised expected version and cleared stale history/no secret or DOM overflow. Earlier enabled 12/12 had also passed; intermediate concurrent build/edit caused one local reset failure, final exact serial retest passed. Client contract 3/3 tests (decimal edge cases, strict responses and ambiguous outcomes); existing 12 read/preview Node tests pass. No changes to database migration/ACL/RPC or auth middleware; #120 prior native and actual local GoTrue/PostgREST tests are predecessor evidence, not rerun in reset cloud environment. Merged [#121](https://github.com/pikkst/Eventnexus.eu/pull/121) exact main `824b904e616bafd90e1e89e97d82b764a0d8d1c9` [CI 51728595501](https://github.com/pikkst/Eventnexus.eu/actions/runs/51728595501) passed all three jobs, including 288 default E2E, 18 enabled read E2E, 34 enabled writer/composer E2E and database concurrency. [Review workflow proposal](pay001-draft-review-workflow-proposal.md) calls for separately named/authorized independent reviewer, owner-provisioned scope, evidence of never-disclosed/never-issued/unaccepted, distinct writer/reviewer, restrictive hold/release, atomic exact version/generation decision and audit; no authority or historical self-certification created. Owner must decide assignments, evidence and hold/case/audit policy and accountant-approved issued evidence before live activation. No production migration/flag, real data, actual quote approval/issue, deletion, invoice, payment or email.
  - **PAY-001 owner-only commercial acknowledgement candidate (25 Dec 2026):** Owner selected that they personally confirm commercial drafts in a distinct explicit action and audit trail; ordinary admin may not confirm. This DOES NOT authorize the owner to attest external non-disclosure/never-issued/never-accepted status, release holds, purge or issue financial evidence. Exact merged #121 main `824b904e616bafd90e1e89e97d82b764a0d8d1c9`. Actual additive migration `20261225053000_pay001_owner_commercial_confirmation.sql` creates an initially disabled/unassigned private singleton owner authority (database-owner provisioning only; never inferred from email, role alone or caller actor; rotates authority epoch on every update) and private append-only commercial acknowledgement audit linked to immutable draft/version, owner and admission epochs, actor and DB timestamp, no copied scope/price/customer details. Audit follows unissued draft via cascade; actual deletion/audit/backup policy remains separately pending. Current admin identity and exact owner grant plus existing DB gates/current project/lead/open admission and all historical minted provenance are independently checked. Latest exact minted unknown or internal draft may be projected to current owner only for commercial acknowledgement; prior history must have explicit retention classification, holds/external/accepted/issued/missing/stale provenance deny even owner. Review binding is opaque hash of exact immutable draft identity, project/lead/version/owner/admission epoch and current disposition; never return raw draft/token or identity. Write uses compatible existing lock order, exact reviewed version and binding, atomic single audit with same-request replay; owner may acknowledge their own commercial draft without any change to classification, normal read, writer eligibility or hold. Separate third server flag `EVENTNEXUS_PROJECT_QUOTE_OWNER_CONFIRM_ENABLED=false`, real existing protected admin SSR owner panel and same-origin POST route, explicit checkbox, no client service credentials, retry only exact confirmation on lost reply, stale content removed on rejection/navigation/new draft. Actual native PostgreSQL 17.12 exact guarded runner passed all 23 migrations, unchanged historical test22–26 and prior 3+10+6 concurrency cases; new rollback test27 ACL, disabled/unassigned authority, ordinary admin denial, current binding/provenance, exact audit/replay, late audit failure rollback, owner revocation/epoch rotation, unknown/external/hold denial and no classification elevation; five new actual designated lock waits (same-confirmation one audit, authority disable, role revoke, hold, admission generation rotation), zero residual temporary DBs and unchanged base/cluster-role sentinels. Thirteen local endpoint tests passed. Actual local GoTrue v2.200.0 password authentication → Astro SSR current owner vs distinct ordinary admin and verified same-origin POST → PostgREST 16.8 → native PostgreSQL17.12 tested unassigned default despite server flags, synthetic owner provisioning, owner-only escaped exact scope/no writer token, ordinary admin SSR and POST denied, direct user JWT RPC denied, exact owner confirmation/replay one audit, normal read and new version remain held, revoked owner denied, all fixtures deleted and all gates OFF/owner unassigned. Actual Chromium 149 desktop/mobile (390px) synthetic loopback Auth/REST: 2/2 default-off, 14/14 opt-in owner cases (explicit checkbox, confirmed no action, denied/malformed projections, same lost-reply retry); additional 8/8 existing composer and stale owner review removal on new save, no external browser origin. Merged [#122](https://github.com/pikkst/Eventnexus.eu/pull/122) exact main `40a705195c1b7765681c6a4920619f41f7cdffd9` [CI 51740087552](https://github.com/pikkst/Eventnexus.eu/actions/runs/51740087552) passed all three jobs, including 290 default E2E, 18 enabled read, 34 writer/composer, 16 owner-confirmation E2E and all 23 migrations/races; no production migration, owner provisioning, activation, real data, actual issuance, quote acceptance, legal retention change, deletion, invoice, payment or email. Separate classification/case/hold/retention/audit/accountant approval and production activation remain mandatory; owner commercial acknowledgement is not external-fact evidence.
  - **PAY-001 default-off owner-only internal working revision lane candidate (25 Dec 2026):** Owner explicitly approved offline build/test of revisions and atomic migration rehearsal, not production release. Exact merged #122 main `40a705195c1b7765681c6a4920619f41f7cdffd9`, tree `3863b2159e253f59551e667ec132ec6acaf3037f`. New additive migration `20261225071000_pay001_owner_working_quote_lane.sql` (Git blob `1361b19a8673fbf686a25282e91eaf7c0e18e3d8`) creates separate working DB gate OFF, immutable project/lead/admission-generation/owner-epoch audit and app-origin marker per draft, no ordinary/service control DML. Existing admission gets a lane discriminator default false, not a classification/backfill; old entry points reject working lane under project lock even if marker missing, normal old read and owner confirmation projection reject working lane, original non-working behavior retained. Eligible only exact current provisioned owner/current admin, current lead, new/reviewed project without any existing admission/history/pending/marker; explicit admission binding+checkbox, server generation, same exact request may recover its empty admission only. Acknowledgement required for each exact previous working version; new immutable versions atomically record app-origin, unknown legal disposition and consumed intent, exact same-token/payload replay, commercial audit separate. Working owner-only projection/confirmation verifies prior exact current-generation origin and commercial acknowledgement; all drafts remain unknown, hold/external/accepted/issued/missing origin or classification changes, stale actor/owner epoch, restricted project/admission, reassociation fail closed. No ordinary unknown history or legal retention/expiry eligibility; quote-linked cleanup held, pending-only cleanup cascades marker and no resurrection. Actual admin project detail working panel and one same-origin registered POST route require all four server flags including `EVENTNEXUS_PROJECT_QUOTE_WORKING_ENABLED=false`, explicit admission/owner acknowledgement and existing exact frozen cents/scope retry, no old normal composer when working panel active. Initial owner acknowledgement and next revision require deliberate reload, no automatic new version. Actual native UTF-8 PostgreSQL17.12 exact guarded runner passed 24 migrations, unchanged test22–27 and prior 3+10+5+6 race cases, new test28 two versions, ACL/legacy compatibility and blocked project, origin/admission injected rollback, exact replay and no classification elevation; nine designated working lock waits (admission replay, legacy writer race, save replay, confirmation→mint, hold, owner and role revoke, reassociation, pending-only cleanup/no resurrection), zero temporary DBs and unchanged base/cluster-role sentinels. Actual local GoTrue v2.200.0 password owner and distinct ordinary admin → actual Astro SSR+POST → PostgREST16.8 → native PostgreSQL17.12 with synthetic identities proved two complete working revisions, exact admission/mint/save/confirmation replay, owner-only pending content/ordinary deny, direct user JWT/legacy denial, next mint held before each acknowledgement, two immutable origins/audits and both unknown, normal read and revoked owner denied; all fixtures removed and gates restored OFF. Actual Chromium149 desktop/mobile (390px) synthetic loopback Auth/REST 2/2 default-off +12/12 opt-in exact final (admission, empty/lost save, pending/lost confirmation, confirmed revision and inaccessible ordinary state). Initial actual browser 500 traced to Astro shorthand fragment/less-than parsing; corrected and typecheck/browser reran green. Exact six-migration bundle rehearsal in guarded owned DB strips only outer BEGIN/COMMIT and uses single transaction with pre/post gate+legacy ACL sentinels; success rolled back and injected division-by-zero left no partial schema. Separate actual official Supabase CLI3.8.0 local custom PostgreSQL127.0.0.1:54331 only: generated one synthetic 20990101000000 bundle file (SHA256 `1c67c0689055d205b7b99802de228f2e208ec73babd3e516034db959c709882a`); injected SQLSTATE22012 left billing schema absent and no ledger entry, successful apply recorded exactly one local ledger entry with gates OFF/raw revoke, repeated apply did not duplicate. No production ledger repair or actual release file/version chosen. Full local lint/typecheck/build, prior client/read-preview and endpoint tests verified. Merged [#123](https://github.com/pikkst/Eventnexus.eu/pull/123) exact main `16b4d5234e3afc63971533c894326fe8de221d5a` [CI 51807095913](https://github.com/pikkst/Eventnexus.eu/actions/runs/51807095913) passed all three jobs. Production read-only checkpoint found PAY-001 schema and all migrations absent, historical ledger drift: do not blindly db push/replay all files. Separately approve exact production atomic release map/preflight/backup and actual owner verified identity, one synthetic smoke and scoped cleanup before any real activation. App-origin is not external non-disclosure/issuance/acceptance evidence; separate case/hold/rights/retention/backup/accountant/issued-evidence policy remains mandatory before real customer data or financial action. No production migration, owner assignment, deployment, actual quote approval/issue, deletion, payment, invoice or email.

  - **PAY-001 dedicated release manifest and preflight candidate (25 Dec 2026):** Owner approved offline build/test only. Exact merged #123 main `16b4d5234e3afc63971533c894326fe8de221d5a`. Ordinary repo push fails against observed 16 historical ledger rows (12 unmatched timestamps), and after bundle would fail on the additional release ID. A mixed release directory with original six sources would request out-of-order apply; never use include-all or repair historical ledger. New `scripts/releases/pay001-release-manifest.json` pins exact observed version/name history, direct project endpoint identity, full 71 prerequisite columns/12 PK-FK-unique constraints/15 ACL rows and six exact source SHA256s; no personal records read. Generated dedicated release-view history-only stubs raise if ever executed; exact bundle source hash `1c67c0689055d205b7b99802de228f2e208ec73babd3e516034db959c709882a`, CLI 3.8.0 parsed statement digest `c2e6d2bb5fd4d2768d2caef4e1830ae8f3fbdd606090a0b4a762d26f970cf75f`, exact explicit version descriptor (never auto-select production release ID), stable expected ledger identity before/after, strict target/UID/ACL/catalog and dry-run output. All four DB gates OFF, owner unassigned, private tables empty, legacy raw writer not executable, exact service RPC signatures/body and security modes; any drift blocks. Actual native PG17.12 runner in separate unique guarded fixture and pinned CLI tested first plan exactly one bundle, injected actual CLI failure without partial schema/ledger, one bundle ledger row and unchanged historical markers, two no-op and two next-successor-only plans, rejecting wrong target/hash/manifest/ledger/schema/private grants, malformed plan and unauthorized command; prior native historical tests/races preserved. Production-review descriptor is intentionally not an authorization or connected target proof; no production DB connection, credentials, migration/apply, owner assignment, deployment, actual quote, invoice, payment or email. Separate approval and proven direct TLS endpoint/credential read-only production preflight, backup and actual version/frozen manifest approval remain required. See [dedicated release runbook](pay001-release-process.md). Hosted CI pending for this candidate.
  - **PAY-001 release planner CI correction (25 Dec 2026):** Exact Draft [#124](https://github.com/pikkst/Eventnexus.eu/pull/124) initial head `ac5042c60a173dc9b860103b4b962aeebee6bf7c` [CI 51815777091](https://github.com/pikkst/Eventnexus.eu/actions/runs/51815777091) quality lane passed, native local DB/RLS and 21 unit tests passed in hosted Supabase lane; first release fixture plan blocked on unexpected CLI update cache, then owned DB teardown passed; E2E skipped. Official pinned Supabase CLI v3.8.0 source `edb86b937cc7130d711efe9f4e3015289c31dc5b` documents the update notifier's raw GitHub release tag or empty offline-backoff cache, and explicit `SUPABASE_NO_UPDATE_NOTIFIER=1` disables the fetch, notice and cache. Actual pinned binary locally with notifier enabled created an empty offline cache; with opt-out no cache. Controlled valid raw `v3.8.1` tag fixture in actual binary produced a version notice when enabled, none when opted out (not a claim the hosted cache contained that exact tag). Correction shares sanitized environment for version, plan and test-only apply, runs all in isolated generated workdir, requires exact CLI 3.8.0 unchanged, and rejects any unexpected cache (empty/valid/malformed/oversized), sibling/link/symlink. No parser acceptance widening, no source/manifest/ledger/ACL/target/teardown relaxation. Actual isolated native PG17.12 CLI release rehearsal and prior 3+10+5+9+6 waits passed with opt-out; both owned fixture DBs removed, zero residual; 24 pure tests passed. Hosted rerun pending. No production connection, migration, deploy, activation or financial operation.

## Phase 4A - Admin Operations Foundation

### ADM-002: Create admin auth tables and Supabase Auth configuration

### Task Description

Set up the database tables and Supabase Auth settings required for admin authentication before any admin routes or UI are built.

## User Story

> As an admin user, I want to sign in with a secure account so that only authorized team members can access the admin workspace.

## Acceptance Criteria

- Supabase Auth email/password and magic link are enabled for the Eventnexus project.
- A `profiles` table exists with auth user ID and role column.
- An optional `admin_users` table exists for Phase 4A admin membership if profiles alone is insufficient.
- Initial admin user is created in the Supabase Auth users table with role `admin`.
- RLS is enabled on `profiles` and direct browser table/column access is denied. The protected server verifies the authenticated identity and reads the role with the service-role client.

## Definition of Done

- Supabase Auth settings are updated.
- Migration SQL for `profiles` (and `admin_users` if needed) is committed.
- At least one admin user exists with role `admin`.
- RLS policies for `profiles` are defined and documented.

**EST:** 3 SP

**RT:**
**QA:** Production Auth settings and linked admin verified; #95 main CI and post-migration protected admin session passed on 22 Dec 2026.

- [x] Task ID: ADM-002 - **Complete for the internal admin-only v1**

> Repository implementation exists in `supabase/migrations/202508120001_create_profiles.sql` and `supabase/migrations/202508120002_create_admin_users.sql`, with RLS tests under `supabase/tests/`. The live Supabase email/password and magic-link Auth settings, public sign-up policy, and one confirmed admin linked to a `profiles` row with `role = 'admin'` were verified on 22 Dec 2026.

---

**22 Dec 2026 operational reconciliation:** Production Auth provider settings,
public signup disabled and one confirmed linked admin were inspected. The
audit found no direct table-level browser grants on profiles; legacy recursive
policies and repo grants differ. Live column grants and legacy RPC permissions
still require an exact pre-apply metadata check. For the internal admin-only v1,
the forward migration converges on server-only role lookup and disables
legacy browser-callable profile RPCs, preserving existing identities and roles.
The historical acceptance criteria below for directly accessible personal
profiles and browser role-management RPCs are superseded in v1; self-service
profile management requires a separate future authenticated portal design.
Production application and live protected admin-session verification were completed on 22 Dec 2026; see the checkpoint below.
The local compatibility rehearsal passed: all 15 migrations plus 12 SQL test
files on a fresh PostgreSQL 17 database; a separate modeled legacy upgrade
preserved existing admin/member roles, project status, message history and
simulated provider acceptance, with legacy messages still excluded from send.
The profile permission test and six admin DB suites also passed after upgrade. The final role-trigger regression also passed on both shapes, and 22 local admin authentication and access tests passed with synthetic credentials.

**Production checkpoint (22 Dec 2026):** The explicitly authorized four migrations were applied from main commit `649996a8c1beb07537a0300bcc93e68512fe7a81` ([CI #51120871708](https://github.com/pikkst/Eventnexus.eu/actions/runs/51120871708)). Preflight verified table/column grants, recursive policies, historical draft/lease RPC body digests and constraints. Postflight confirmed the expected migration aliases, RLS on the protected tables, no direct anon/authenticated table or column rights, no profile/admin membership policies, and the trusted-role trigger. One linked confirmed admin, one project, two messages and one accepted delivery remained present; no old message was made customer-delivery eligible. The existing authenticated project detail loaded with status history and message preview; no live status change, draft save, or email was performed. See `supabase/migrations.md` for the canonical file-to-ledger mapping.

### ADM-002.1: Prevent users from promoting their own profile to admin

### Task Description

Fix the privilege escalation vulnerability in the `profiles_update_own` RLS policy that allows any authenticated user to update their own `role` column to `admin`.

## User Story

> As a system administrator, I want to prevent non-admin users from escalating their own privileges so that only authorized server-side paths can assign or revoke admin roles.

## Acceptance Criteria

- An authenticated user cannot update `profiles.role` for themselves or anyone else via direct UPDATE.
- Only an explicitly authorized server/admin path can assign or revoke admin roles.
- User-owned updates remain possible only for approved fields such as `full_name` and `email`.
- Automated RLS tests cover self-update, cross-user update, admin promotion, and admin demotion attempts.

## Definition of Done

- The `profiles_update_own` policy has been removed or replaced with a restricted alternative.
- A `profiles_update` SECURITY DEFINER function allows users to update only `full_name` and `email`.
- A `profiles_set_role` SECURITY DEFINER function allows only admins to change roles.
- A `BEFORE UPDATE` trigger prevents non-admin users from changing the `role` column via direct UPDATE.
- Database tests in `supabase/tests/profiles_rls_test.sql` cover self-update, cross-user update, admin promotion, and admin demotion attempts.

**EST:** 3 SP

**RT:**
**QA:**

- [x] Task ID: ADM-002.1

---

### ADM-002.2: Remove recursive profiles RLS policies

### Task Description

Fix the recursive RLS policies on `public.profiles` where admin policies query the same RLS-enabled table from within their own policy definitions, causing potential infinite recursion errors.

## User Story

> As an admin user, I want admin authorization checks to work reliably without triggering RLS recursion errors so that profile reads and admin operations succeed at runtime.

## Acceptance Criteria

- Selecting and updating one's own profile does not produce an RLS recursion error.
- Admin checks do not directly query the same RLS-protected table from its own policy.
- Normal users cannot read or update other profiles.
- Admins can perform only the explicitly intended operations.
- Automated database tests cover normal-user and admin access paths.

## Definition of Done

- The `profiles_admin_select_all` and `profiles_admin_update_all` policies no longer use recursive `EXISTS (SELECT 1 FROM public.profiles ...)` subqueries.
- A `public.is_admin()` SECURITY DEFINER function with locked-down `search_path` replaces the recursive subqueries.
- Database tests in `supabase/tests/profiles_rls_test.sql` cover normal-user and admin access paths without recursion errors.

**EST:** 2 SP

**RT:**
**QA:**

- [x] Task ID: ADM-002.2

---

### ADM-002.3: Block direct anonymous inserts into project_leads

### Task Description

Remove unrestricted INSERT policies on `public.project_leads` that allow both `anon` and `authenticated` roles to insert rows directly through the Supabase REST API, bypassing server-side validation and abuse controls.

## User Story

> As a system administrator, I want to prevent direct database inserts into `project_leads` so that all lead submissions go through the validated server-side API endpoint.

## Acceptance Criteria

- `anon` and ordinary authenticated clients cannot insert directly into `project_leads`.
- Valid website submissions still work through `/api/submit-lead`.
- Attempts through the Supabase REST API using the anon key are denied.
- Database tests verify read, insert, update, and delete behavior for all relevant roles.

## Definition of Done

- The `project_leads_anon_insert` and `project_leads_authenticated_insert` policies have been removed.
- SELECT, UPDATE, and DELETE policies remain deny-all for anon and authenticated roles.
- Database tests in `supabase/tests/leads_rls_test.sql` cover all roles and operations.

**EST:** 2 SP

**RT:**
**QA:**

- [x] Task ID: ADM-002.3

---

### ADM-002.4: Add abuse protection and request-size limits to lead submission

### Task Description

Implement layered abuse protection for the `POST /api/submit-lead` endpoint, including Turnstile verification, rate limiting, request size guards, field allowlists, honeypot checks, minimum completion time, duplicate suppression, and generic client errors with structured server-side logging.

## User Story

> As a system administrator, I want the lead submission endpoint protected against automated abuse so that spam, excessive requests, and invalid data cannot overwhelm the database or notification services.

## Acceptance Criteria

- Submissions without a valid anti-bot token are rejected.
- Repeated submissions are rate-limited with a clear 429 response.
- Oversized bodies and excessive repeated fields are rejected before database insertion.
- `features`, `technicalNeeds`, and `integrations` are validated against stable identifiers and count limits.
- Automated tests cover valid submission, invalid token, rate limit, oversized body, and repeated-field abuse.
- Protection works in the Cloudflare deployment environment.

## Definition of Done

- Turnstile token verification is implemented in the submit-lead endpoint.
- Rate limiting is keyed by IP plus a secondary fingerprint.
- Request body size is checked before parsing.
- Array fields are validated against allowlists with count and length limits.
- Honeypot and minimum completion time checks are implemented.
- Duplicate submission suppression is implemented.
- Generic client errors are returned instead of detailed field-level validation errors.
- Structured server-side logging is implemented.
- Automated tests cover all abuse protection scenarios.

**EST:** 5 SP

**RT:**
**QA:**

- [x] Task ID: ADM-002.4

---

### ADM-003: Implement server-side admin auth helpers and middleware

### Task Description

Add server-side auth helpers and Astro middleware to protect `/admin/*` routes using Supabase Auth session validation and admin role checks.

## User Story

> As an admin user, I want the application to enforce protected access to `/admin/*` so that unauthenticated or unauthorized users cannot reach the admin workspace.

## Acceptance Criteria

- A server-side auth helper validates Supabase Auth sessions and reads the admin role.
- Astro middleware protects all `/admin/*` routes.
- Unauthenticated requests redirect to `/admin/login`.
- Authenticated non-admin requests return 403 Forbidden.
- No client-side code exposes tokens, redirect logic, or lead data.

## Definition of Done

- `src/middleware.ts` protects `/admin/*`.
- `src/lib/auth/session.ts` exports a server-side admin session helper.
- `src/pages/admin/login.astro` exists as a placeholder or working sign-in page.
- `src/pages/api/admin/auth/login.ts`, `logout.ts`, and `me.ts` are implemented.
- Secrets remain server-side only.

**EST:** 5 SP

**RT:**
**QA:** Isolated access tests cover role and redirect boundaries. Production admin access passed. On 23 Dec, cookie-free live GET requests for /admin, /admin/projects, /admin/leads and /admin/mail all redirected to /admin/login (302, no-store); login returned 200/no-store; /api/admin/projects returned 401/no-store/noindex. On 23 Dec 2026 after #102 [main CI 51218689412](https://github.com/pikkst/Eventnexus.eu/actions/runs/51218689412) succeeded, the owner authorized one disposable, auto-confirmed non-admin identity in production. Supabase password authentication and user verification succeeded (HTTP 200, authenticated identity); EventNexus password login redirected to `/admin/login?error=forbidden` (303) without issuing admin cookies. With that identity's genuine session, `/admin`, `/admin/projects`, `/admin/leads`, `/admin/mail`, the existing synthetic project detail, and `/api/admin/projects` all returned 403/no-store without issuing cookies; `/api/admin/auth/me` returned 200/no-store with `authenticated: false`. Global sign-out returned 204. The owner separately confirmed deletion of only the disposable identity; Supabase confirmed successful deletion. An existing admin's synthetic project page reloaded successfully after cleanup. No invitation or mail was sent, no project/customer data or existing administrator role changed, and public signup stayed disabled.

- [x] Task ID: ADM-003

---

### ADM-004: Build admin project board list page

### Task Description

Implement the admin project board view with server-side data fetching, filters, and row navigation to project detail pages.

## User Story

> As an admin user, I want to view all project requests on a board so that I can review status, timeline, and budget at a glance.

## Acceptance Criteria

- The project board renders a table on desktop and stacked cards on mobile.
- Filters exist for status, project type, timeline, budget range, and date range.
- Each project row or card shows title, lead name, project type, status, timeline, budget range, and created/updated dates.
- Clicking a project opens `/admin/projects/[id]`.
- Data is fetched server-side through an admin-protected API route.

## Definition of Done

- `src/pages/admin/projects/index.astro` renders the project board (ADM-009 splits the dashboard at /admin from the board; old filter URLs redirect).
- `src/pages/api/admin/projects.ts` returns filtered project data.
- Board component uses server-side data only.
- Board loads without client-side auth logic.
- Mobile layout is readable and accessible.

**EST:** 3 SP

**RT:**
**QA:** No admin project board or admin project API exists in `main` as of the 2026-08-12 audit.

**Implementation:** Read-only board, filters, pagination, protected list API and a minimal project summary. Conversion, editing and status transitions remain out of scope. The ADM-007 production schema gate passed on 20 Dec 2026. The ADM-003 integration fixture now checks that the board reads projects only after the refreshed session and admin role are verified; denied requests must not read projects. Local Playwright verification against the built site passed all 12 admin-access checks on desktop Chromium and Pixel 5. PR #74 CI run 50580117712 passed quality gates, clean-database migrations/RLS and Playwright. PR #74 merged into main at d69e8b8 on 21 Dec 2026; post-merge CI and production validation are tracked separately. The board does not create projects from new inquiries.

**Production acceptance (23 Dec 2026):** Exact main d9ad89ee6bf07e3f41e2a5bcda3a5e22ae758961 CI 51197752254 succeeded. Authenticated live board showed the existing internal test project with all eight required columns. Combined status/type/timeline/budget/date filters included that project; changing status to Completed excluded it, Clear filters restored it. At a 390 px viewport the table was hidden and the full project card visible without horizontal overflow (document scroll width 375 px); reset viewport and project link opened the correct detail. Cookie-free requests were denied as above. No project, customer, authentication or email data changed. Focused local desktop and 390 px Playwright regression passed 6/6 (anonymous and non-admin access gates, project creation/board/card/navigation, API denial and no-store/noindex). ADM-004 is complete for the internal v1; the subsequent real non-admin login acceptance is recorded separately under ADM-003.

- [x] Task ID: ADM-004

---

### ADM-004.1: Paginated project follow-up drilldown

#### Task Description

Complete the ADM-004 project-board prioritization workflow and ADM-009.1 dashboard attention queue: the dashboard intentionally shows only five projects in each follow-up bucket, but the prior generic board link sorted by creation date and did not locate the remaining scheduled work. Extend the existing board, not a separate list or reminder system.

#### User Story

> As an administrator, I want to open the full overdue or upcoming follow-up queue from the dashboard, apply existing project filters and page through it, so that no project hidden by the dashboard preview is lost.

#### Acceptance Criteria

- Dashboard bucket links open the existing board with a validated `follow_up=overdue` or `follow_up=upcoming` filter. The board filter, due date display and API use the same Tallinn civil-date window and active lifecycle status contract as the dashboard.
- The database applies the follow-up and existing filters before deterministic earliest-date/ID pagination (25 rows plus one lookahead; retain the existing bounded page limit), and next/previous links preserve the filter. Unfiltered board query/order/response shape and legacy redirects remain unchanged.
- Reject invalid/duplicate filter parameters before data reads, invalid/closed/duplicate/out-of-order and out-of-window returned rows, and distinguish unavailable data from an empty queue. Protected verified admin only; no new API, schema, customer communications or write.
- Mobile and desktop board rows show the existing follow-up date only when this filter is selected. Dashboard previews stay bounded and continue to link to project details.

#### Definition of Done

- Exact unit and synthetic upstream tests verify query shape, calendar boundaries, status/filter intersection, ordered pagination, denied access, malformed responses, failure and empty cases.
- Actual desktop/390 px browser navigation from the dashboard to the filtered board, including next/previous page and existing navigation, passes without overflow. Format, lint, type check and production build pass.
- Exact hosted CI succeeds and separately authorized read-only live smoke verifies the UI without touching project records. No live verification assumed from local tests.

**EST:** 2 SP

**RT:** Merged in #126; exact PR CI 51874639265 passed. Main CI 51881301390 subsequently passed; live smoke pending.

**QA:** Local candidate (26 Dec): 14/14 board unit/SDK cases, 16/16 focused dashboard/board browser and API cases across desktop and 390 px (initial mobile dev-toolbar pointer interception corrected with accessible Enter activation; exact changed case rerun 2/2), and 2/2 additional real production-build Wrangler Pages preview checks (desktop pointer and Pixel 5 touch tap, no development toolbar). Shared Tallinn window and closed-status exclusion, ordered 25+1 pagination, strict filter rejection, existing board/API compatibility, empty and unavailable distinct, actual page 2 and role/no-store/noindex verified. All tests use synthetic upstream; no production data. Format, lint, Astro check and actual build passed. Exact PR CI 51874639265 passed; merged main 2e496dcc925d6023be9af439d9abc343ec329848. Main CI 51881301390 subsequently passed; independent live acceptance pending.

- [ ] Task ID: ADM-004.1

### ADM-004.2: Paginated read-only inquiry inbox

#### Task Description

Complete the existing ADM-003/ADM-004 inquiry browsing workflow. The authenticated inbox previously returned only the latest 25 submissions and required an exact ID (often from a notification email) to locate an older inquiry. Add a bounded server-side navigation path through the existing inquiry list without depending on email delivery or converting any inquiry to a project.

#### User Story

> As an administrator, I want to browse earlier inquiries in the protected inbox and still find a known request by exact ID so that I can review all reachable incoming work without relying on mail or manually collecting reference IDs.

#### Acceptance Criteria

- Existing inbox displays up to 25 inquiry rows per bounded page, querying 25+1 ordered by submission timestamp/ID descending. Previous/next links preserve the page; a page limit is explicit if additional rows exist at the limit. Dashboard preview continues to use its existing five-row query.
- Keep exact UUID lookup independent of list pagination; selecting a request resets the page and returns at most the exact matching inquiry. Reject malformed or duplicate page/reference parameters and incompatible page/reference combinations before querying.
- Preserve current verified administrator-only server-side role resolution, minimal ID/date/status/title projection, escaped text, no-store/noindex and private referrer behavior, and existing inquiry detail links. No contact fields, new schema, writes, mail, payment or provider access.
- Distinguish genuine empty list, empty older page, missing exact request, invalid parameters and unavailable/malformed upstream; reject duplicate/wrong-ID/over-limit responses rather than showing partial or misleading results. No total count or transactional snapshot across pages is claimed.

#### Definition of Done

- SDK tests verify exact projected columns, deterministic ordering, bounded range, preview compatibility, denied role, strict validation, lookup and failure/empty cases.
- Actual desktop and 390 px mobile browser tests verify page movement, older exact lookup, privacy/links, protected routes and responsive layout; format, lint, type check and production build pass.
- Exact hosted CI succeeds and separately authorized production read-only smoke is performed. No live record creation, messages or production schema changes.

**EST:** 2 SP

**RT:** Local independent implementation and focused testing complete; hosted CI and live verification pending.

**QA:** Local candidate (26 Dec): 38/38 focused SDK, original intake-observability and actual desktop/390 px browser/API tests passed; 6/6 additional real built Wrangler Pages preview tests passed including desktop pointer and Pixel 5 touch activation of Next page. Tests confirm 25+1 exact query/ordering, older request navigation, exact ID lookup/reset, unchanged five-row dashboard query, contact-field exclusion, denied access, invalid/duplicate parameters, empty/overflow/malformed/unavailable states and desktop/mobile layout. Synthetic-only upstream; no production data read. Format, repository lint, Astro check and actual build passed. Candidate began on exact main ee22b7fc997d67e3d1fc987e56c94df9b36309a3 with #126 open; rebased on merged main 2e496dcc925d6023be9af439d9abc343ec329848 without altering the reviewed runtime blobs. Canonical Playwright built configuration explicitly selects the built Worker fixture, preserving the local dev selection. Rebased exact-main verification (26 Dec): canonical built-config test invocation passed 52/52 (38 inquiry/intake/SDK cases including actual built Worker pointer and Pixel 5 tap with its independent fixture and the canonical outer Worker active, plus 14 existing board unit cases); separate existing dashboard/board browser/API regression passed 18/18 using its unchanged synthetic Astro fixture. No retries/skips. Repository lint, Astro check (0 errors, 0 warnings, one existing contact-page hint), actual build and formatting passed. Hosted CI and separately authorized live smoke remain pending.

**CI correction checkpoint (26 Dec):** [#127 CI 51887611957](https://github.com/pikkst/Eventnexus.eu/actions/runs/51887611957), exact head `b3f69f42ad0668f46daf54883a0792fb871baaf3`: Quality passed; Supabase applied 24 migrations, RLS and 24 Python checks passed, then the disposable PostgreSQL guard rejected the actual CLI fallback image `ghcr.io/supabase/postgres:17.12.0.012` after ECR pull retries (pull log digest `sha256:407e2a430da86b95e9bd135dc2fab113265a6074d9c64b20e4f098829c98f626`). E2E did not run. Official pinned [CLI 3.8.0 registry resolver](https://github.com/supabase/cli/blob/edb86b937cc7130d711efe9f4e3015289c31dc5b/apps/cli/src/command-internal/docker-registry.ts) tries ECR then GHCR with the exact same image/tag; its [bundled service image](https://github.com/supabase/cli/blob/edb86b937cc7130d711efe9f4e3015289c31dc5b/apps/cli/src/shared/services/Dockerfile#L10) is that PG17 tag. The test-only correction accepts the two exact official mirror paths with anchored ASCII numeric PG17 tag grammar; Docker Hub, arbitrary overrides, digest suffixes, other paths/majors and spoofed registries remain refused. Container/project/config/port/network, SQL identity and in-container live session challenge are unchanged, as are all disposable and teardown checks. Local regression reproduced the original GHCR refusal, then the actual canonical Python discovery passed 26/26, including the fallback success and 20 adversarial rejected image references before any container exec. No Docker daemon, native PostgreSQL or Supabase CLI present in this isolated workspace; actual hosted fallback connection and concurrency/release checks require a fresh exact-head CI. This is not a digest attestation or production approval; no app/runtime/schema/inquiry code changed.

**Hosted acceptance (26 Dec):** Corrected #127 exact head `0d7419c4df1a6ffba3beadd8fe77ec1aba5edc98` [CI 51891158817](https://github.com/pikkst/Eventnexus.eu/actions/runs/51891158817) succeeded; merged main `86dbb0ee7c8b2524f55f65481630ea78cc51f448` [CI 51903835501](https://github.com/pikkst/Eventnexus.eu/actions/runs/51903835501) all three jobs succeeded (325 default + 88 opt-in browser checks, 24 migrations, 26 pure Python checks and actual disposable DB proofs). Separately authorized live smoke remains pending.

- [ ] Task ID: ADM-004.2

### ADM-004.3: Show project associations in the inquiry workflow

#### Task Description

New submissions and managed projects are distinct records. The existing inquiry status is not a project lifecycle status, and a converted inquiry still shows the original submission status. Make the observed association visible on the inbox and inquiry detail so an administrator can navigate an already-linked project without invoking the existing idempotent create/open POST.

#### User Story

> As an administrator, I want to see whether an inquiry already has a managed project and open that project directly so I can avoid confusing an old submitted inquiry with new unhandled work.

#### Acceptance Criteria

- Existing inbox pages and exact lookup show the original inquiry status explicitly, and distinguish linked project, no linked project from a successful read, and unavailable association. Detail of an already-linked inquiry opens the exact project through a normal GET link; a known unlinked inquiry retains the existing deliberate create/open action.
- One server-only batch GET of only `id,lead_id` for current displayed validated inquiry IDs (maximum 25; no lookahead row, no empty query). Bound the response to requested IDs plus one sentinel; reject wrong IDs, duplicate associations/projects, malformed or oversized responses as unavailable, without partial links or implying absence.
- Verified current admin role and existing no-store/noindex/private referrer rules remain. Failed association reads leave the inquiry readable, visibly unknown and without create/open action. No application write, automatic conversion, new schema, provider, payment or communication in this change. Preserve the existing create/open POST, origin guard, unique relationship and replay behavior when explicitly invoked. Association is a current query observation, not an atomic snapshot or reservation.
- Existing dashboard preview, ordered pagination, exact request lookup, detail contact boundary and existing project lifecycle remain unchanged.

#### Definition of Done

- SDK tests verify exact request, narrow fields, row/ID validation, role and input denial, empty and failed states.
- Actual built desktop and 390 px Pixel 5 browser/HTTP tests verify list and detail association display, direct GET/touch navigation to the project and no write, unavailable/malformed behavior and existing intentional create/reopen workflow. Lint, format, type check and production build pass.
- Exact hosted CI succeeds and separately authorized read-only live acceptance is performed; no live writes or automatic conversion.

**EST:** 2 SP

**RT:** Local bounded implementation and focused testing complete; hosted CI and live acceptance pending.

**QA:** Exact main `86dbb0ee7c8b2524f55f65481630ea78cc51f448`; canonical built-config focused invocation passed 50/50 (10 real built Worker browser/HTTP including true desktop click and Pixel 5 touch to actual synthetic project detail, 8 association SDK, 26 prior inquiry, 6 synthetic intake). The original inquiry status is distinct; batch query includes only the 25 visible IDs excluding the lookahead, no extra contact fields; exact older-page lookup, known/unknown, malformed and empty cases and denied access tested. Existing creation/board route test initially timed out at its unchanged 30s boundary after adding two extra navigation assertions; moved the new post-creation association check into an independent HTTP case, preserving original creation/replay/board assertions and no timeout increases/skips. Final focused existing creation, separate post-create read and dashboard browser/API regression passed 22/22 with retries=0. Lint, Astro check (0 errors, 0 warnings, one pre-existing contact hint), real build, formatting and whitespace checks passed. Synthetic upstream only; no real records, mail, payment, schema or runtime activation. Hosted exact-head and separate live read-only acceptance remain pending.

- [ ] Task ID: ADM-004.3

### ADM-005: Build admin project detail view with status management

### Task Description

Implement the project detail page showing lead data, internal notes, status tracker, and allowed status transitions.

## User Story

> As an admin user, I want to open a project detail page so that I can review full lead information and update the project lifecycle status.

## Acceptance Criteria

- The detail page shows lead contact info, project info, scope, timeline, budget, existing assets, internal notes, status, and communication history.
- Admin can edit internal notes, lead score, next action, follow-up date, assigned admin, and project value estimate.
- Admin can transition the project status using allowed transitions only.
- Invalid transitions return a clear error without changing data.
- Every transition records admin user ID and timestamp.

## Definition of Done

- `src/pages/admin/projects/[id].astro` renders the detail view.
- `src/pages/api/admin/projects/[id].ts` handles project detail fetch and update.
- `src/pages/api/admin/projects/[id]/status.ts` validates and applies status transitions.
- Status transition rules from `admin-operations.md` are enforced server-side.
- Audit transition events are recorded.

**EST:** 5 SP

**RT:**
**QA:** No admin project detail/status implementation exists in `main` as of the 2026-08-12 audit.

**In progress (20 Dec 2026):** Read-only detail builds on ADM-004. Contact, scope, assets, internal tracking and recent saved messages are shown only to verified admins. Editing, allowed transitions with audit, and production verification remain open. No lead conversion or email sending is included. Local desktop and 390px mobile tests passed (26/26, including the ADM-003/004 regression checks); repository lint, Astro check and build passed. Tests used a synthetic upstream.

**In progress (21 Dec 2026):** The inquiry detail now offers an admin-only create-or-open action. It links one project to the existing inquiry, leaves the inquiry and any existing project unchanged, and sends no email. The action uses the unique lead relationship for retries and concurrent submissions. The 18 desktop and Pixel 5 Playwright cases passed with a synthetic upstream, including the inquiry-to-board journey, duplicate handling, and denied requests. Lifecycle edits and production verification remain open.

**In progress (21 Dec 2026):** PR #75 merged to main at `ab9af58`. The next slice adds lifecycle writes. The local transition policy pins the documented graph, explicit terminal confirmation, explicit archive override, and a required note when returning delivery to work. The local status slice now includes the forward migration, an admin-verified atomic status-and-audit write with revision checks, and a protected form and history on the project detail page. Isolated PostgreSQL 17 applied the repository migrations and passed role, stale request, audit, and forced-rollback tests. All 30 local desktop/Pixel 5 and transition policy tests passed with a synthetic upstream. General project-field editing, production migration and production verification remain open. No notification is sent.

**23 Dec 2026 – next ADM-005 slice:** Separate versioned admin-only project tracking form for notes, score (0–100), next action, follow-up, assigned administrator and EUR estimate. No lifecycle or email side effects. Keep editing hidden until the migration is applied and verified; existing read-only detail remains usable. Production read-only checkpoint after #98: authenticated dashboard, test project and original inquiry opened successfully; disabled inbound view reported unavailable. Main CI 51171777973 passed. Focused local verification: 10/10 desktop and mobile Playwright cases (including 390px form, same-origin admin-only writes, stale rejection, optional-field clearing and read-only fallback); Astro check, repository lint and formatting passed. The new SQL fixture is included in clean-database CI; production migration and live tracking write remain separately gated.

**Production acceptance (23 Dec 2026):** #99 main CI 51189464429 all success. Owner-authorized migration `adm005_project_tracking` applied once; repository version 20261222220500 -> production ledger 20261222230004, exact blob 84678edb1d71b6c4080f9c0d49f00de8ffdc1a21. Actual signed admin test project form saved a temporary next action and restored the original null. Postflight revision 0 -> 2; other tracking fields, lifecycle status/revision, two messages and zero status events unchanged. Existing lifecycle transition and audit contract covered by green canonical CI and migrated production schema; no extra production status mutation. No mail sent. ADM-005 complete for internal v1.

- [x] Task ID: ADM-005

---

### ADM-006: Implement admin client messaging API and UI shell

**Production rollout preflight (22 Dec 2026):** The profile role lookup,
status audit, delivery receipt projection and confirmed-send migrations must
be reconciled before enabling client mail. Keep both customer-send flags off
until the exact approved production migration plan, administrator login and
the provider send/receive path have passed verification. The local schema
reconciliation does not send emails or change live data.

**Customer send confirmation (22 Dec 2026):** The administrator must confirm the exact current inquiry address and saved message. A distinct disabled-by-default send gate and service-only claim prevent replay, stale content and legacy draft sending. The provider receives only a matching frozen payload. Production activation and migration verification remain separate.

**Customer draft composer (22 Dec 2026):** The admin can explicitly choose customer delivery, preview the current linked inquiry address and exact message, and save through the separate customer draft RPC. This is disabled by default; internal drafts are unchanged and there is no customer send button or provider call. The send action and final address/content confirmation are the next slice. Production enablement also requires the migration and admin access verification.

**Customer sending preparation (22 Dec 2026):** A draft must be created explicitly for customer delivery. The service-only database claim checks the confirmed address and saved subject/body against the current linked inquiry and draft, takes one durable lease, and does not retry an uncertain attempt. Existing drafts and the internal smoke path are unchanged. A fresh, network-isolated PostgreSQL 17 database applied all 14 migrations and passed all six admin fixtures. The customer send UI, route and production rollout remain separate and off.

**Production smoke (21 Dec 2026):** After [#86](https://github.com/pikkst/Eventnexus.eu/pull/86) and green main CI, exactly one approved retry reached the test inbox. Resend reported delivery and the test inbox independently confirmed arrival. The single-draft gate was removed and the production send button was verified absent. No customer sending was enabled.

**In progress (21 Dec 2026):** Project history distinguishes saved drafts, a started send, Resend acceptance, rejection and unknown outcomes using the existing delivery rows. It never presents provider acceptance as delivery. Persisting verified, per-recipient Resend delivery events and surfacing their final outcomes are separate next work.

**Receipt isolation candidate (22 Dec 2026):** The shared Resend account can emit delivery events for other domains. Receipt mode verifies the raw signed body within a 64 KiB limit, admits only a supported single-recipient event from the exact configured sender, and never invokes the generic event store for filtered events. Unknown provider/recipient pairs remain ignored by the existing receipt RPC. No schema or provider settings change here. Before activation, verify the approved migrations and green main build, set the server-only webhook signing secret, verify the configured EventNexus sender and configure exactly the five supported delivery event types. Enable receipt-only mode before enabling the provider endpoint; on rollback disable the provider endpoint before turning receipt mode off, because the legacy handler remains generic. Keep customer-send, client-draft and smoke-send flags off during rollout. A controlled reply test on 22 Dec confirmed outbound and inbound transport through Resend; the raw receiving view contains the reply. The existing inbound webhook returned HTTP 200 with public landing-page HTML instead of an ingestion acknowledgement; provider success alone therefore does not prove admin inbox delivery. Repair and verify inbound routing as a separate task. No paid Inbox was provisioned. Confirm an operational monitored reply workflow before opening customer mail. No email or provider activation is authorized by this checkpoint.

**Inbound review candidate (22 Dec 2026):** The separate signed POST at the existing inbound path is disabled until explicitly enabled. Accept only Resend's email.received event with one exact configured recipient and no ambiguous routing; project and other account addresses are ignored without a database call. Persist only bounded metadata in a service-role-only table unique on provider email ID. Identical replay returns duplicate; conflicting metadata for an existing provider ID returns JSON 409 without altering the existing record. The authenticated Kirjad view shows the latest 50 messages; opening a message requests a bounded plain-text preview from the fixed Resend receiving endpoint using a separate configured key. No HTML, headers, raw downloads, attachments, automatic responses, workflows or role decisions are executed. Apply the new migration only after green CI and approval; configure the separate endpoint signing secret and explicit mailbox, verify existing provider read access without expanding key scope, and keep the provider webhook disabled until the gated route has been deployed and verified. Failed provider access shows an unavailable preview; the metadata remains for human review. The signed payload authenticates Resend as the emitter, not the underlying SMTP envelope recipient; received_for comes from message headers. Exact To filtering is therefore only a conservative candidate, not proven cross-account isolation. Keep inbound ingestion off until verified provider envelope-destination evidence or actual domain/account isolation is established. Do not widen shared keys. Disable the existing provider webhook before staging a disabled route, to avoid unnecessary retries; it returns JSON 503 rather than falsely acknowledging with HTML. Keep customer-send flags unchanged. Metadata retention and operational review of any pre-existing inbound backlog are separate before activation.

### Task Description

Implement the messaging API and a minimal admin messaging UI for sending templated and custom client messages.

## User Story

> As an admin user, I want to send and review client communication messages so that I can keep clients informed without leaving the admin workspace.

## Acceptance Criteria

- Admin can select a message template or write a custom message in the project detail view.
- Messages are stored server-side before sending.
- Emails are sent via Resend to the lead email address.
- Message history is visible in the project detail view.
- Failed email sends do not delete the stored message.

## Definition of Done

- `src/pages/api/admin/projects/[id]/messages.ts` stores and sends messages.
- Message type templates exist for acknowledgment, clarification request, proposal sent, status update, and delivery notification.
- Resend errors are logged without blocking message storage.
- Project detail view lists message history and includes a send-message form.
- Lead email address is not exposed in client responses.

**EST:** 5 SP

**RT:**
**QA:** No admin project messaging API/UI exists in `main` as of the 2026-08-12 audit.

**In progress (21 Dec 2026):** The protected project detail has a local-only composer with five templates, custom text and a plain-text preview. Changing the selection does not replace the draft until the admin presses the template button. The draft is not saved or sent. The focused desktop and 390px mobile Playwright checks passed against a synthetic upstream; template selection, custom text, safe preview and the absence of writes were verified. The next slice must bind the recipient to the linked inquiry server-side, persist the exact submitted text before delivery, and keep failed or uncertain provider outcomes visible in history without automatically resending. Test with a synthetic provider; no live email is part of this slice.

**In progress (21 Dec 2026):** The local admin-only draft endpoint now stores the exact message and associates it with the linked inquiry, without accepting a recipient from the client. Matching retries reuse the same row; changed content with the same intent is rejected. PostgreSQL 17 applied all migrations and the ADM-007, ADM-005, and ADM-006 SQL fixtures passed through the Supabase CLI. Four focused desktop/mobile Playwright checks passed with a synthetic upstream. No production migration, draft button, or mail-provider call is included in this slice.

**In progress (21 Dec 2026):** The project detail now offers an explicit Save draft action after preview. When the result is uncertain, it keeps the original payload and intent ID for a same-tab retry. A confirmed save can be viewed in communication history and is marked as not sent by email. Six desktop and 390px mobile Playwright cases passed with a synthetic upstream, including a simulated lost response after saving, retry with one row, and history. This does not enable sending. The next slice must distinguish provider acceptance, delivery and uncertain responses; test response loss and deduplication-window expiry with a fake provider before any live send.

**In progress (21 Dec 2026):** The delivery guard is a local, dependency-injected module, not a live endpoint or worker. It requires an authorized durable claim with frozen recipient/content; a retry uses the same server-derived intent key. It keeps acceptance (with provider ID), rejection, and uncertain outcomes distinct and never calls the provider after the conservative retry window. Five fake-provider tests passed for lost replies, expiry, provider rejection, unavailable storage, and concurrent attempts. Before wiring a provider, implement the atomic claim/settlement store, actor/recipient checks and versioned webhook reconciliation. Use provider delivery evidence before displaying Delivered.

**In progress (21 Dec 2026):** The atomic delivery claim and settlement are locally implemented in a forward-only migration. A timed lease has one token; stale tokens are rejected, accepted drafts cannot be claimed again, and a changed recipient or elapsed safe window requires reconciliation. Isolated PostgreSQL 17 applied the full migration history, and Supabase CLI fixtures 13–16 passed, leaving no data behind. No production migration or Resend adapter is part of this slice. Live preview worked on the existing test project; production did not yet have the earlier draft-save migration from #77.

**Production verification (21 Dec 2026):** #77 draft save was applied using the exact reviewed SQL and is recorded in Supabase as 20261221161701 (repository file 20261221151437, same migration name). Do not apply that SQL a second time. The existing synthetic project gained exactly one unsent test draft, visible in history. This does not authorize or verify outgoing Resend delivery.

**In progress (21 Dec 2026):** The outbound adapter uses the existing server-side Resend SDK with the immutable draft payload and its idempotency key. A provider ID means accepted, not delivered; conflicts, throttling and uncertain failures are not treated as definitive rejection. Eight test cases passed with simulated SDK responses and the existing retry guard. No route or worker invokes the adapter. Before enabling sends, connect the database lease to an explicitly authorized send route, bound the outbound request by the lease, and reconcile delivery through signed provider events.

**In progress (21 Dec 2026):** The delivery RPC adapter maps a server-verified project, actor and configured sender to claim and settlement. It validates the returned token, frozen recipient/content and lease bounds before the guard allows a provider call; a malformed or expired claim stops before the provider. Eleven local tests passed across the RPC adapter, guarded retries, and simulated Resend replies. No route calls this store or the Resend adapter yet. The next slice must bind an explicit admin send request to this store and cap the network attempt within the lease, then reconcile signed provider events.

**In progress (21 Dec 2026):** The test-only Resend boundary is off by default. It requires a server-configured project, draft and single recipient; it refuses a different fixture before claiming, and refuses to call Resend if the actual frozen address differs from the allowlist. No HTTP entry point, configuration activation, or provider call yet. Fourteen local simulated tests passed across the test gate, database RPC adapter, guard and Resend adapter. Reconciliation and the authorized send entry point remain open.

**In progress (21 Dec 2026):** The same-origin, admin-only test-send endpoint is disabled by default and requires explicit confirmation, an exact server-side project and draft, and a single frozen recipient. It uses Resend's HTTPS send API with the existing key and stable draft key, an abortable request bounded by the lease, and does not expose the recipient or provider ID in the response. No admin button, production setting, migration or live send is part of this slice. Seventeen local tests passed, including disabled-route behavior, cross-origin rejection and a bounded simulated Resend request. Delivery reconciliation and a controlled activation run remain separate.

**In progress (21 Dec 2026):** The authenticated project history can expose an explicit Send test email action for the one configured unsent draft and its matching test inbox. This does not expose a customer send action. A provider acceptance message points the operator to the inbox rather than claiming delivery. Keep production test configuration off outside the authorized single-draft run.

**Production checkpoint (21 Dec 2026):** The approved delivery lease migration from #80 (repository version 20261221161433, blob df9401b3) was applied once and is recorded as 20261221174421. RLS is enabled, anonymous and authenticated users cannot read delivery rows, and claim execution remains service-role only. One new purpose-labelled internal draft was saved unsent on the existing synthetic project. The test switch is still off; no send has been attempted. Do not reapply the migration SQL.

**Production smoke checkpoint (21 Dec 2026):** The authenticated UI emitted one request for the approved internal draft, but no delivery row or Supabase claim RPC request was recorded. No email was dispatched. All four temporary test settings were removed; a successful same-SHA deployment and disappearance of the test action confirmed rollback. A local Wrangler Worker reproduced the defect: an empty HTTP POST can have a non-null stream with no bytes. The smoke handler now accepts this empty-stream form and refuses content without buffering it. Do not retry production without new scope confirmation and a green build.

**Production smoke checkpoint (21 Dec 2026, retry):** The corrected POST reached the durable claim and settled to unknown without a provider ID; Resend showed no matching POST. The test gate was removed and the production redeploy verified with no test button. Local Wrangler reproduced the cause: Workers rejects the fetch redirect mode `error` before transmission. Use `manual` and never follow or accept a redirect. Keep the existing uncertain attempt intact, the test gate off and general outbound mail disabled. A new live smoke requires explicit approval and a safe single-attempt plan.

**In progress (21 Dec 2026):** The local receipt projection binds supported Resend outcomes to both the accepted provider ID and the frozen recipient. It keeps sending and delivery states separate, leaves early matching events retryable, and does not store a second copy of the recipient or message. Three parser tests and all five admin SQL fixtures passed on isolated PostgreSQL 17 with the full migration history. The existing signed webhook route and admin history now share an off-by-default receipt gate. With it on, admin history shows confirmed recipient-server acceptance or a known failure/complaint for an exactly matched message. If the receipt lookup fails, history falls back to Resend acceptance without claiming delivery. Desktop and 390px mobile checks passed with the gate on and off, along with existing signed-webhook, parser, and transport-state checks. Next: review the PR, apply the migration with separate approval, and verify provider configuration before activating the flag. This change does not send email or backfill previously handled events.

**Production checkpoint (22 Dec 2026):** All four missing database migrations are now applied and confirmed. The existing authenticated test project opens, its audit history is empty as expected, the template preview works, and the two earlier messages remain visible with the accepted/unsent distinction. Customer-delivery eligible count is zero. No send, new draft, status transition, receipt backfill or feature flag change was performed. Resend lists the canonical `/api/webhooks/resend` endpoint as disabled and the separate `/api/inbound/resend` endpoint as enabled; the latter is not evidence that incoming replies are usable. The previous approved outbound smoke reached its test inbox, but the reply route remains unverified. Next: verify monitored EventNexus Reply-To/receiving inbox, verify the correct signed delivery webhook and secret without exposing it, activate receipt projection only after explicit operator approval, then perform a separately approved bounded send-and-reply smoke. Do not retry the historical accepted draft or open customer sends until these checks pass.

**Production checkpoint (23 Dec 2026):** With explicit owner approval, the signed delivery receipt webhook was restricted to `email.delivered`, `email.bounced`, `email.failed`, `email.suppressed` and `email.complained`; the separate inbound webhook remains disabled. The signing secret was saved as an encrypted production binding, receipt mode was enabled and the exact green main [9278128](https://github.com/pikkst/Eventnexus.eu/commit/927812879adaac368bb2909c2f2478dfa5029266) was redeployed once ([Cloudflare deployment](https://dash.cloudflare.com/75a7e416c8fe322a81b90d0b6a36f5e7/pages/view/eventnexus/ffbe50e9-778c-4196-8d3f-7fd33f17793b), success with production alias; [main CI](https://github.com/pikkst/Eventnexus.eu/actions/runs/51228667444)). Deployment settings verified receipt flag `true`, encrypted signing secret, and absent customer-send, inbound and smoke flags. Production POST negative checks: unsigned 400 `Missing signature headers`, invalid signature 401 `Invalid signature`, inbound disabled 503 `unavailable`. Existing admin project reloaded with preserved accepted/unsent history; only then was the receipt webhook enabled and its exact five subscriptions verified. No new email, receipt backfill, customer send, or inbound activation occurred. A separately authorized new internal test message is still required to prove signed provider receipt reconciliation and admin display; the old accepted message must not be retried. Disable the receipt endpoint before disabling receipt mode on rollback.

**Production delivery acceptance (23 Dec 2026):** Owner approved one new internal test draft and exactly two redeploys. Exact [main 09d9b3e](https://github.com/pikkst/Eventnexus.eu/commit/09d9b3e6f951562908ddf457c8dbfd34ad734e9c), [main CI 51338454073](https://github.com/pikkst/Eventnexus.eu/actions/runs/51338454073) all three jobs successful. Verified one new unsent draft on the existing synthetic project, bound to its unchanged test recipient and administrator, with no prior delivery. The [first deploy](https://dash.cloudflare.com/75a7e416c8fe322a81b90d0b6a36f5e7/pages/view/eventnexus/ba803047-f620-4d7b-9e03-89cfeda7c552) enabled only that project/draft/recipient; one send button was visible on that draft. One confirmed submission at 15:32 Tallinn produced an accepted delivery; Resend returned delivered for provider ID 01a2a31a-9df3-7471-99cd-bfe4dcf3028b. The matching authenticated receipt projection recorded delivered at 2026-12-23 13:32:41.471 UTC and Gmail independently contained exactly one matching message. The [second deploy](https://dash.cloudflare.com/75a7e416c8fe322a81b90d0b6a36f5e7/pages/view/eventnexus/ed8105a1-26f2-4b4e-a7b6-94b46bab2fa6) returned the test enable flag to false, retained receipt mode and encrypted signer, and was verified as active on the production alias. Authenticated project history showed “Accepted by the recipient’s mail server” for the new draft, the prior accepted/unsent records remained unchanged, and no test-send button remained. No retry, customer send, inbound activation, migration or provider subscription change. Signed receipt reconciliation is accepted for this tested delivered outcome; other outcomes remain covered by synthetic tests. ADM-006 stays open pending monitored reply isolation and customer-send acceptance.

### Manual incoming reply fallback (23 Dec 2026)

- Description: Record a real received reply that the administrator has independently reviewed in the existing monitored mailbox, without activating the shared-account inbound webhook or granting full-account Resend API access.
- User story: As an administrator, I want to preserve a client's necessary plain-text reply in its project while automatic recipient isolation remains unproven.
- Acceptance criteria: Opt-in server-only setting; protected project-scoped read and append; explicit observed sender/recipient match to the currently linked inquiry and configured mailbox; date, subject and body bounds; exact replay and stale/conflicting association rejected; audit actor/date; distinct manual-unverified label; no provider call, automatic send, workflow or status changes. Missing migration must not break outgoing history.
- Definition of done: Reviewed additive service-role-only migration and SQL fixtures, synthetic authenticated real route/desktop and mobile tests; explicit production migration and separate opt-in approval still required. Do not mark the automated inbox or customer-send gates complete.
- EST: 3 SP
- RT:
- QA (23 Dec 2026): Astro check 0 errors/0 warnings (one pre-existing contact page hint); repository lint and scoped formatting passed. Four focused authenticated synthetic browser cases passed: default-off desktop/mobile and opt-in desktop/390px mobile with same-intent response-loss retry. The initial opt-in run reached the form but timed out on pointer stability within the 30-second test budget; the bounded 90-second keyboard-accessible path passed both cases. A disposable network-isolated PostgreSQL 17.12 instance applied all 18 ordered migrations and passed test_21 (ACL, actor/project/inquiry binding, validation, exact record and replay; zero retained fixture rows). No production migration, provider calls, messages sent, or settings changed. Existing signed receipt workflow remains separate.

**Production migration checkpoint (23 Dec 2026):** The owner authorized the single #106 migration and one internal record test. Exact green main `1876d3b3a8bfdc78e016fc82eede36ff6fece57b`, [CI 51375692483](https://github.com/pikkst/Eventnexus.eu/actions/runs/51375692483) all three jobs successful. The reviewed SQL was applied once and recorded as production version `20261223164831` (repository `20261223152000`). RLS enabled, anon/authenticated table reads and RPC execution denied, service-role insert allowed and update denied. Existing one project and three outgoing messages preserved, manual history initially empty. The owner-approved manual-only flag was enabled, then exact main was redeployed once ([Cloudflare a8593e1b](https://dash.cloudflare.com/75a7e416c8fe322a81b90d0b6a36f5e7/pages/view/eventnexus/a8593e1b-dd91-40b9-8c9f-7b0225bc5c96), successful production alias). The actual previously received 22 Dec internal reply was inspected and its necessary plain text was saved exactly once through the authenticated existing test project UI at 19:02 Tallinn. One matching manual record and the original three outgoing records remained in the database; the history displayed reported addresses, received date, recorded actor/time and explicit unverified observation wording. The form confirmed no email was sent. Receipt mode stayed true, one-draft send mode false, customer-send and automated inbound gates absent. Manual recording is accepted for the tested scope; automated inbound and customer-send acceptance remain open.

**Envelope routing feasibility (23 Dec 2026):** The exact locked Wrangler 4.120.1 / Miniflare 5.20260804.0-alpha runtime was used on a separate cloud computer, and all six cases passed again on the Windows checkout with scoped lint and formatting. Run `node scripts/proofs/email-envelope-local.mjs` after `npm ci`. Six synthetic local email events verified: matching envelope with unrelated To header accepted, wrong envelope with matching To rejected, lookalike recipient rejected, simulated sink failure surfaced, oversized raw MIME rejected, and explicit resubmission after failure reached the handler. The simulator returns HTTP 200 after handler rejection, so decisions are checked from proof markers, not inferred from HTTP status. Its failure case was HTTP 500; this does not prove actual SMTP retries or durable idempotency. No actual provider, DNS, authentication or storage call was made. Keep automated inbound disabled; next prove a durable isolated sink, source authentication and independent routing in a separately reviewed slice.

**Local durable sink feasibility (23 Dec 2026):** The follow-up proof `node scripts/proofs/email-durable-sink-local.mjs` (after `npm ci`) is based on the separate #107 envelope proof. It uses the same locked Miniflare runtime and a dedicated local SQLite-backed Durable Object in a fresh temporary directory. In 17 synthetic email invocations, exact SMTP envelope checks rejected four unauthorized sender/recipient cases (including misleading MIME To); three messages lacking a harness attestation were rejected, including forged Authentication-Results/SPF headers; and an expressly attested oversized message was rejected. Direct HTTP read and write attempts returned 404. Three concurrent exact replays created one record; different exact bytes with the same MIME Message-ID created another. A transaction interrupted after its tentative write left no record; a simulated lost acknowledgement after commit preserved one record. After disposing and restarting the runtime, records and raw byte hashes survived; exact replays added nothing, and explicit retry of the interrupted transaction added one record. The other recipient's sink remained empty. The proof uses local-only out-of-band synthetic fingerprints bound to the exact sender, recipient and raw byte hash, not real sender authentication; no MIME header can supply that fixture. The local simulator's rejection markers and persisted rows establish these decisions, not HTTP 200 as SMTP acceptance. Actual SMTP redelivery behavior, byte normalization across deliveries, trusted sender authentication (including aligned SPF/DKIM/DMARC evidence obtained independently of message headers), operational isolation of a dedicated reply domain, storage retention/limits/access, and safe production integration remain unproven separate gates. No production Worker, DNS, Supabase, provider call, real mail, send flag or database change; temporary synthetic persistence is removed on exit. This is proof only, not a production sink. Keep automated inbound and customer-send disabled.

**Offline direct-MX authentication fixture (24 Dec 2026):** The standalone local test `node --test scripts/proofs/email-direct-mx-auth-local.test.mjs` passed 55/55 cases with scoped ESLint, Prettier and diff checks. It is not a deployable parser: a private test-only symbol supplies synthetic direct-MX provenance; a conservative ASCII header/result grammar fails closed on unsupported or ambiguous syntax, enforces declared size and header bounds, never scans later Authentication-Results and admits only a matching DMARC author-domain result. The success value remains a synthetic domain candidate with mailboxVerified false. No actual provider, Worker, SMTP, storage or production change. See the [direct-MX acceptance runbook](adm006-direct-mx-acceptance.md) for matrix and remaining production parser, streamed-byte, routing, retention and redelivery gates. Prior #107/#108 proof behavior is unchanged; neither proof was rerun for this fixture-only slice.

**Offline one-message metadata lifecycle (24 Dec 2026):** `node --test scripts/proofs/email-one-shot-metadata-local.test.mjs` passed 5/5 cases including 16 actual local Miniflare email handler invocations, a bounded stream, one atomic SQL terminal marker, challenge/envelope/provenance checks, duplicate suppression by one-shot cap, distinct unavailable diagnostic (message rejected), private-only inspection, restart and synthetic-clock alarm cleanup/expiry fence. Only singleton/outcome/mailbox_verified=0/timestamps are persisted; no raw MIME, identity, subject/challenge or message hashes. No true SMTP/authentication/actual alarm-delivery proof, production parser/Worker configuration, provider, DNS or mail changes. See [direct-MX runbook](adm006-direct-mx-acceptance.md) for precise separately owner-gated isolated configuration and one-message test proposal, free quotas, rollback and provider analytics/PITR retention caveats. Current mail and application data were not touched.

- [ ] Task ID: ADM-006

---

### ADM-007: Apply Supabase schema and RLS policies for admin tables

### Task Description

Create the `projects` and `project_messages` tables and apply RLS policies so that only authenticated admin access is allowed server-side.

## User Story

> As an admin user, I want secure admin data storage so that project data and messages remain private and only accessible through protected server-side routes.

## Acceptance Criteria

- `projects` table exists with lifecycle status, admin notes, lead score, next action, follow-up date, assigned admin, and project value estimate.
- `project_messages` table exists with sender type, sender email, message type, subject, body, and email delivery fields.
- RLS denies public SELECT/INSERT/UPDATE/DELETE on both tables.
- Server-side API routes use `SUPABASE_SERVICE_ROLE_KEY` for admin access.
- Admin reads and writes are allowed only after role verification.

## Definition of Done

- Migration SQL for `projects` and `project_messages` is committed.
- RLS policies are documented in `supabase/leads-schema.sql` or a new `supabase/admin-schema.sql`.
- API routes use server-side Supabase client with service role key.
- RLS policies are verified in the Supabase dashboard.

**EST:** 3 SP

**RT:**
**QA:** No `projects` or `project_messages` migration exists in `main` as of the 2026-08-12 audit.

**Production schema evidence (20 Dec 2026):** The four versioned project migrations were applied together. Both empty project tables have RLS enabled, public application roles have no data privileges, and the server role retains access. The existing intake record remained unchanged. ADM-007 stays open until the admin application routes are verified in production.

**Acceptance (23 Dec 2026):** Versioned project and message tables, server-only role/RLS checks and prior production draft save already verified. Production project table RLS and anon/authenticated denial reconfirmed before ADM-005 tracking migration; the existing admin-only project/detail/message history read and one scoped tracking edit plus restore succeeded. New tracking RPC has service-role-only execute. CI 51189464429 all success. No changes to customer records or communication history.

- [x] Task ID: ADM-007

> PR #65 is scoped to the project and project-message schema, database role grants,
> and clean-database verification. The API routes, project board, status transitions,
> and client messaging remain separate, and no production migration is implied.

---

### ADM-008: Add smoke tests for admin access and status transitions

### Task Description

Add automated smoke tests covering admin login protection, invalid status transitions, and basic admin project flows.

## User Story

> As an admin user, I want reliable admin workspace behavior so that access control and status workflow errors are caught before they affect delivery.

## Acceptance Criteria

- A test verifies that unauthenticated requests to `/admin/*` redirect to `/admin/login`.
- A test verifies that authenticated non-admin requests to `/admin/*` return 403.
- A test verifies that invalid status transitions return 400 and do not change project status.
- A test verifies that allowed status transitions update status and record metadata.

## Definition of Done

- Playwright tests exist for protected admin access and status transition rules.
- Tests can run with `npm test`.
- Tests do not depend on real secrets.

**EST:** 3 SP

**RT:**
**Ready for review (21 Dec 2026):** The existing admin access suite covers anonymous redirects and non-admin 403 responses. ADM-008 adds coverage for disallowed status transitions, unknown states and invalid revisions: HTTP 400, no write RPC and no change to project or audit history. The allowed-flow test now checks the actual synthetic write and audit record and that a stale retry adds no second event. All 18 targeted Playwright cases passed with synthetic credentials; lint and the Astro check passed. No production migration or live data change is included.

**Acceptance (23 Dec 2026):** #89 main CI 50913403042 and #98 main CI 51171777973 passed production-like desktop/mobile synthetic route, status and audit tests. This task specifies automated tests, not production writes. No real secrets used.

- [x] Task ID: ADM-008

---

## Phase 5 - Deployment

> Audit note: the deployment is represented by the current repository/site state, but Cloudflare dashboard-only settings and secret values cannot be independently verified from GitHub.

- [x] Connect GitHub repository to Cloudflare.
- [x] Configure Cloudflare build settings.
- [x] Configure environment variables in Cloudflare.
- [x] Deploy preview environment.
- [x] Verify production build.
- [x] Move `eventnexus.eu` DNS when ready.
- [x] Verify SSL, redirects, and canonical domain.
- [x] Add sitemap.txt for Google Search Console.
- [x] Add robots.txt for AI search crawlers.

## Phase 6 - Quality And Maintenance

- [x] Add linting and formatting.
- [x] Add smoke tests for critical pages.
- [x] Add accessibility checks.
- [x] Add a dedicated [content review checklist](content-review-checklist.md).
- [x] Add release checklist.
- [x] Add CI quality gates and end-to-end coverage for critical flows.
- [x] Add production-like Playwright execution with desktop and mobile Chromium coverage.
- [x] Add API/E2E coverage for localized submissions, invalid input, anti-bot failure, rate limiting, oversized requests, and Resend webhook verification/idempotency.
- [x] Add public privacy notice and consent-aware analytics behavior for all five locales.
- [x] Add operational retention cleanup scripts for leads and webhook events.
- [x] Replace manual Supabase schema application with ordered, versioned migrations and clean-database CI verification.
- [ ] Keep `project-memory.md` updated with decisions.

## Phase 7 - Internationalization

- [x] Add i18n translation infrastructure (src/i18n/)
- [x] Translate all page content to English, Russian, German, Finnish, Estonian
- [x] Translate all form fields, buttons, and UI labels
- [x] Add language switcher component to navigation
- [x] Update pages for locale-aware routing
- [x] Verify translations across all pages
- [x] Update docs for i18n decisions

### ADM-009: Admin dashboard and navigation

- [x] Build and verify a dashboard with recent inquiries and recently updated projects.
- Keep Project Management first in the navigation and Inquiries second. Keep the existing detail routes, filters, and role checks. Dashboard reads are bounded and do not send mail or write data.
- Local verification: 16 focused Playwright checks passed, including desktop and 390 px navigation, keyboard entry to the filtered board, partial data failure, and admin access gates. Lint and Astro check passed. Production acceptance: 23 Dec 2026 authenticated live dashboard shows recent inquiries and projects; the existing test project and its original inquiry open via the dashboard; no new records or mail. Main CI 51171777973 passed.

### ADM-009.1: Project follow-up attention queue

#### Task Description

Extend the admin landing dashboard with a bounded read-only attention queue using the existing ADM-005 follow-up date and next action. Do not introduce reminders, statistics, schema changes, or communication side effects.

#### User Story

> As an administrator, I want overdue and soon-due project follow-ups visible immediately so that I can open the corresponding project and decide the next action without searching through the board.

#### Acceptance Criteria

- Prioritize overdue projects and separately show today plus the next seven calendar days in Europe/Tallinn. Closed statuses (completed, archived, rejected) are excluded; delivered and on-hold projects can still require an explicit scheduled follow-up.
- Each query requests six rows in deterministic due-date/id order; show at most five and explicitly indicate additional records, never claim a complete count.
- Distinguish an unavailable source from an empty list; reject invalid or contradictory dates and preserve the existing recent-project/inquiry panels and navigation.
- Every displayed project links to its existing detail route. Server-only, current authenticated administrator role, minimal projection, escaped text, no-store/noindex response; no new schema, writes, contact fields, mail, payment, or provider call.

#### Definition of Done

- The actual admin dashboard renders the new panels before recent work; desktop and 390 px mobile are readable without horizontal overflow.
- Synthetic role-gate, exact query shape, timezone/date, invalid/closed row, bounded overflow, partial failure, empty and escaped-content tests pass; lint, format, type check and build pass.
- Exact hosted CI succeeds and separately authorized production read-only smoke verifies existing admin access and data without mutating projects. Local verification alone does not close this task.

**EST:** 2 SP

**RT:** Local implementation and focused testing completed; exact hosted CI and production acceptance pending.

**QA:** Local candidate verification (26 Dec): 20/20 targeted tests passed (12 HTTP/role/date/response checks and 8 actual Chromium desktop/390 px browser checks). Includes Tallinn midnight/DST/leap boundaries, strict query shape, closed/invalid data rejection, concurrent conflicting dates, bounded overflow, partial outage and genuine empty, escaped action/title, no-store/noindex and project navigation. Synthetic upstream only; no real records read. Hosted CI and production acceptance pending.

**Integration checkpoint (26 Dec):** [#125](https://github.com/pikkst/Eventnexus.eu/pull/125) exact PR CI [51867677103](https://github.com/pikkst/Eventnexus.eu/actions/runs/51867677103) succeeded and merged to main `ee22b7fc997d67e3d1fc987e56c94df9b36309a3`. Main CI [51871074808](https://github.com/pikkst/Eventnexus.eu/actions/runs/51871074808) was in progress at the start of ADM-004.1 and later succeeded; no production smoke performed here.

- [ ] Task ID: ADM-009.1

## Immediate Next Steps

### Current delivery checkpoint — 26 Dec 2026

The August audit and the December 19 continuation review above are historical checkpoints. Current internal v1 delivery is recorded by the individual task acceptance entries.

- **Complete:** ADM-002, ADM-002.1–ADM-002.4, ADM-003, ADM-004, ADM-005, ADM-007, ADM-008 and ADM-009. The project board acceptance in [#101](https://github.com/pikkst/Eventnexus.eu/pull/101) passed all three [main CI jobs](https://github.com/pikkst/Eventnexus.eu/actions/runs/51209763281) and the existing synthetic project was verified in the live desktop and mobile board. No new customer records or messages were created.
- **ADM-003 — production acceptance complete:** The owner-approved disposable authenticated non-admin was denied access to all six protected page/API requests (403/no-store), admin login and session escalation were denied, and the existing admin's project detail reloaded successfully after the test identity was signed out and removed. No public sign-up, role change, customer record change or mail occurred. See the ADM-003 QA entry for exact results.
- **ADM-006 — remaining operational acceptance:** Stored drafts and exact-message confirmation are implemented, and the controlled outgoing and incoming Resend transport tests passed. Signed receipt processing for the delivered outcome is now independently verified in production; the admin reply inbox remains unverified. The old inbound webhook was disabled before #98 was merged; its new gated endpoint and review view are not enabled. The inbound migration, provider read access and reliable envelope-recipient isolation remain separate gates. Do not enable the inbound route on header-only recipient evidence. Keep the existing outgoing Resend setup and current customer-send gates unchanged. Use the existing verified mailbox workflow; no new paid service or DNS change without approval.
- **ADM-006 — release order:** Verify the exact sender and current database migration ledger. The owner-approved bounded delivery-receipt configuration and five supported event subscriptions are active after the exact green production redeployment and negative signature checks on 23 Dec. The single approved receipt test and test-mode shutdown are complete (see production delivery acceptance above). Verify monitored replies with proven destination isolation before separately authorizing customer delivery. Record provider acceptance separately from recipient-server delivery; never retry historical accepted or unknown test messages. Keep customer-send disabled until the remaining gates pass.
- **ADM-006 — automated reply routing gate (24 Dec 2026):** The local envelope and durable replay feasibility proofs are merged through [#108](https://github.com/pikkst/Eventnexus.eu/pull/108); real SMTP redelivery, sender-domain evidence, storage access/retention and routing isolation are unverified. See the [direct-MX acceptance runbook](adm006-direct-mx-acceptance.md) for the read-only DNS checkpoint, the documented Cloudflare first-header trust boundary, the domain-not-mailbox authentication limit, the offline proof matrix and separately owner-gated operational sequence. The current apex MX belongs to the existing receiving service; independent Cloudflare subdomain onboarding without apex changes is unproven. A separate unused apex is only a conditional internal test candidate, not an approved configuration. Do not grant the shared-account receiving key, use header-only recipient evidence or hash raw MIME as a production retry identity. Keep current Resend outgoing/signed receipts, manual fallback, disabled automated inbound and disabled customer-send unchanged. The offline strict direct-MX and one-shot metadata lifecycle fixtures passed; a suitable smoke-only parser, owner-approved isolated route and one real sender-domain evidence test remain separate next gates. No infrastructure, DNS, production data or mail changes.
- **ADM-006 - separate apex preflight (24 Dec 2026):** #110 is merged at `a1c162da07637820887862cd42ca26ffcf2440f5`; main CI 51471139538 passed all three jobs. The owner confirmed rootwise.site is unused for mail and authorized needed isolated test configuration changes. Both authoritative nameservers returned no MX or apex SPF records; preserve existing website DNS and verification records. Account-level routing/catch-all/plan and exact DNS additions are not yet verified: the Cloudflare dashboard remains at sign-in and existing CLI authorization could not complete the read-only request. No settings, DNS, Workers, provider access, data or mail changed. Preserve the existing EventNexus and Krunditark mail services; perform the remaining read-only preflight and review the isolated smoke-only candidate before provisioning.
- **ADM-006 - isolated smoke Worker candidate:** The dedicated inert configuration, bounded single-message handler and private SQLite marker are implemented and five local synthetic suites passed (65/65 including previous proof suites). Wrangler dry-run passed with only the isolated binding and blank disabled configuration. Exact hosted CI, account-level DNS/routing/plan preflight, reviewed configuration, live one-message acceptance and cleanup remain open. No route, DNS, production or mail change.
- **ADM-006 current isolated routing checkpoint (26 Dec 2026; supersedes earlier preflight-only notes):** [#111](https://github.com/pikkst/Eventnexus.eu/pull/111) merged with canonical main CI 51489546260 green. The owner-approved isolated rootwise.site routing exploration progressed to one authorized test message, which returned terminal recipient rejection (SMTP 550 5.1.1). Subsequent dashboard verification reported the domain's Email Routing enabled, but the exact test routing rule and catch-all remained disabled. No second message or automated inbound activation followed; no real inbound acceptance, recipient isolation or sender authentication was established. Preserve EventNexus apex mail, Reply-To and current outgoing/receipt configuration. Keep automated inbound disabled; any further live route/test requires separate authorization.
- **PAY-001 verified checkpoint (26 Dec 2026):** [#124](https://github.com/pikkst/Eventnexus.eu/pull/124) merged exact main `2272cf8105a0eac43dd03847f42bb1b92f6f9d26`; [canonical CI 51826054774](https://github.com/pikkst/Eventnexus.eu/actions/runs/51826054774) succeeded in all three jobs. Dedicated atomic six-source release planner and strict historical ledger matching are verified in isolated CI. Read-only hosted metadata showed the expected 16 historical entries and no billing schema. Direct restricted CLI production authentication remained unverified even though native synthetic TLS and exact dry-run passed; temporary role was revoked and removed. Encrypted backup tooling and synthetic restore worked locally, but the owner credential prompt was cancelled before submission: no production backup or full restore, migration, owner provisioning, billing feature enablement, issuance or payment. Keep production release blocked pending verified direct access, encrypted backup/recovery and separate authorization. Automated inbound mail remains independently blocked pending isolated recipient/authentication evidence; preserve existing mail.
- **Future service payments:** Phase 4 planning remains open until the first actual paid service product, currency, invoicing/tax treatment, refund rules and fulfillment or milestone acceptance are defined. Then compare a hosted checkout with invoice-based payment, including actual processing fees, supported markets, signed webhook verification, durable settlement/idempotency and refund reconciliation. This is planning only: do not create an account, choose a paid plan, enable checkout, collect funds, or implement marketplace escrow as part of the internal admin v1.

Continue to update `task.md` and `project-memory.md` with verified decisions, and use the [content review checklist](content-review-checklist.md) for future public-content changes.
