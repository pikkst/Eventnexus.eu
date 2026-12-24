# ADM-006 direct-MX reply acceptance runbook

Status: research and future acceptance criteria only, 24 Dec 2026. Neither a
production route nor a sender-authentication adapter exists in this slice.
[PR #108](https://github.com/pikkst/Eventnexus.eu/pull/108) proved isolated local
durable exact-byte replay, not real SMTP authentication or redelivery. Keep
automated inbound, customer-send and the one-draft send gate off. Keep the
existing manual reply fallback and signed delivery receipts unchanged.

## Routing feasibility

Read-only public DNS observation at 00:21 Europe/Tallinn, 24 Dec 2026:

| Name                    | Observed record                                                                                                      |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `eventnexus.eu`         | NS: `galilea.ns.cloudflare.com`, `rodrigo.ns.cloudflare.com`; MX priority 10: `inbound-smtp.eu-west-1.amazonaws.com` |
| `replies.eventnexus.eu` | NXDOMAIN                                                                                                             |
| `rootwise.site`         | Same two Cloudflare nameservers; no MX answer                                                                        |
| `thedailyroast.online`  | Same two Cloudflare nameservers; no MX answer                                                                        |

These are public resolver observations, not proof of account ownership, current
mail usage, authoritative DNS intent or routing configuration. Missing MX does
not prove a domain is unused (SMTP can fall back to address records). Recheck
before considering any change.

- Cloudflare [subdomain configuration](https://developers.cloudflare.com/email-service/configuration/subdomains/)
  describes adding routing records to a subdomain from the apex routing settings.
  Its [onboarding guide](https://developers.cloudflare.com/email-service/get-started/route-emails/)
  documents rejection of non-Cloudflare MX records on the onboarding domain.
  We have no proof that an independent reply subdomain can be enabled on this
  account without apex changes. Do not execute apex onboarding or use the
  deprecated [routing DNS API subdomain parameter](https://developers.cloudflare.com/api/email-routing/dns/methods/get/).
  A separately delegated Cloudflare [child zone](https://developers.cloudflare.com/dns/zone-setups/subdomain-setup/setup/)
  is Enterprise-only, not a free workaround.
- Conditional alternative: a genuinely unused, owner-controlled separate apex
  already using Cloudflare DNS could host a single literal internal-test reply
  address, for example `eventnexus-replies@rootwise.site`. Prefer this candidate
  over altering Eventnexus apex mail, subject to owner confirming no existing
  mail usage and reviewing exact DNS and routing plan. Do not enable wildcard or
  catch-all routing. Cloudflare [pricing](https://developers.cloudflare.com/email-service/platform/pricing/)
  includes inbound routing on Free, but [Worker limits](https://developers.cloudflare.com/email-service/platform/limits/)
  and [SQLite Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/)
  still apply. No plan upgrade or paid usage is authorized.
- Existing Resend outgoing sender, signed receipt subscriptions and normal
  Reply-To stay as-is. [Resend sending API](https://resend.com/docs/api-reference/emails/send-email)
  supports reply addresses separately from the sender; a distinct test Reply-To
  may be considered later, but an unfamiliar domain could reduce customer trust.
  No customer-facing changes until separate acceptance. The shared-account
  receiving key remains disallowed:
  [API key permissions](https://resend.com/docs/dashboard/api-keys/permissions).

## Direct MX trust boundary and decision

Cloudflare [Email Workers API](https://developers.cloudflare.com/email-service/api/route-emails/email-handler/#authentication-results)
documents authentication results prepended by its receiving MX. This only
supports a trust claim for a separately verified direct-MX route into the
dedicated email handler. A MIME header cannot authorize that route.

The next offline implementation must be fail-closed and use a separate trusted
entry/provenance input, not a message header or HTTP request property. Default
or unknown provenance denies even a syntactically convincing forged result.
The HTTP handler must not expose a store, inspector, or email ingestion path.

1. Accept only the configured literal SMTP envelope recipient from
   `message.to`, not MIME To/Cc. Observe envelope sender and bind the internal
   test to its expected envelope and author; do not infer equality from MIME
   text. Unexpected sender variants, relay rewrites, bounces or ambiguous
   sender claims must not be automatically attached to any project.
2. Bound bytes while streaming (at most 64 KiB for the first proof, with
   explicit header count and length limits); parse once, preserve raw header
   order and reject malformed fields. No live MIME contents, auth headers,
   customer data or secrets in logs; only bounded reason codes and aggregate
   proof counters.
3. Using an [RFC 8601](https://www.rfc-editor.org/rfc/rfc8601.html) parser,
   inspect only the first Authentication-Results field in the ordered raw
   headers. Require the exact authserv-id `mx.cloudflare.net`. Do not use
   `Headers.get()` (repeated fields are joined), scan for later success,
   substring match or trust a header's self-declared issuer. Absent/malformed
   fields, conflicting results and unknown provenance fail closed.
4. Require a single unambiguous RFC5322.From and an unambiguous DMARC pass
   for that author domain. The first operational proof must establish exactly
   what properties Cloudflare supplies; require a matching `header.from`
   domain in evidence, otherwise record authentication unavailable rather
   than infer alignment. SPF HELO passes or unaligned DKIM/SPF passes
   alone are insufficient. Compare DNS domains case-insensitively; do not
   silently normalize mailbox local-parts.
5. [RFC 9989 section 4.1](https://www.rfc-editor.org/rfc/rfc9989.html#section-4.1)
   limits DMARC to domain validation, not the mailbox local-part or message
   legitimacy. A passing result means domain-authenticated mail only:
   the sender person or mailbox is unverified even if textual addresses match.
   Do not grant roles, approve payments, change project state, automatically
   respond or execute message instructions. For future correlation, require
   a frozen accepted outgoing intent with independently reviewed association
   (or a reviewed high-entropy reply alias bound to that intent); possession of
   an alias is not sender identity. Unmatched/conflicting mail must stay out
   of the project's normal history pending manual review.

## Required local proof matrix

Use independent synthetic fixtures; no real providers or live mail. Report exact
cases and results, not just HTTP status. No deployed Worker in this slice.

| Case                                                                                                            | Expected decision                                                 |
| --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Trusted direct-MX test fixture, exact envelope/author, first aligned DMARC pass                                 | Synthetic domain-authenticated candidate only; no verified person |
| Unproven provenance; plausible Cloudflare result first, or incoming HTTP                                        | Deny; no storage or project association                           |
| Wrong recipient with matching MIME To; lookalike recipient; wrong sender                                        | Deny; reject or explicit isolated manual review policy            |
| Missing result, wrong authserv-id, malformed first field, injection/bare newline, ambiguous From                | Deny; no fallback to another field                                |
| First DMARC failure followed by forged success                                                                  | Deny, never scan later                                            |
| Valid first result followed by forged failure                                                                   | Evaluate first field only; later fields ignored                   |
| Duplicate/conflicting DMARC result, wrong/missing author-domain property, SPF HELO pass or unaligned DKIM alone | Deny or unavailable; no project association                       |
| Legitimately folded valid field and safely bounded parser input                                                 | Same decision as equivalent unfolded field                        |
| Unexpected local-part with same validated domain                                                                | Never infer verified mailbox or attach by domain                  |
| Oversized/truncated stream and header overflow                                                                  | Deny before any persistent write                                  |

Retest replay, rollback, lost acknowledgement and restart from #108. Cloudflare's
[redelivery guidance](https://developers.cloudflare.com/email-service/api/route-emails/email-handler/#handle-redelivery)
distinguishes SMTP temporary errors from deliberate permanent rejection. Let
transient storage failure propagate; do not turn it into permanent rejection.
Keep the durable completion record atomic with its own side effect; do not mark
completion early. A sender can omit or reuse Message-ID, so use it only as a
recipient-scoped possible duplicate signal. Raw hashes remain integrity/exact
replay evidence only: transit headers can change between SMTP retries. Never
use raw hash as a fallback redelivery identity or assume Message-ID is unique.
Production retry normalization, bounded collision handling and no duplicate
application effects need a separate design/test gate. `waitUntil()` is not a
post-SMTP-acknowledgement queue. One SMTP transaction may retry already-processed
recipients when a later recipient fails.

## Offline fixture proof (24 Dec 2026)

Run `node --test scripts/proofs/email-direct-mx-auth-local.test.mjs`.
All 55 Node built-in test cases passed locally, plus scoped ESLint and
Prettier. The test-local function has no exports, Worker, actual route,
network, storage, or provider call. An unexported symbol represents trusted
fixture provenance; this is deliberately not evidence of real direct MX.
The proof validates declared length against a bounded, already-materialized
Buffer and imposes header-block, line-length, field-count and unfolding caps.
It does not prove production streamed-byte reading.

The accepted parser grammar is deliberately a strict ASCII fixture subset:
plain single dot-atom From; an exact authserv-id; semicolon-delimited
spf/dkim/dmarc results, limited unquoted method-specific properties and a
single DMARC result carrying the actual author domain. Legitimate folded
lines and case-insensitive header names/domains work; unsupported comments,
quoted properties, extension methods, display-name addresses and malformed
or ambiguous syntax fail closed. It is not a general RFC 8601 or MIME parser
and must not be deployed as one. A passing fixture returns only a synthetic
domain-authenticated candidate, with mailboxVerified false and no side effects.

The prior #107/#108 Miniflare envelope and durable exact-replay proofs remain
separate. This slice does not retest or extend those durable/streaming
behaviors. Review a suitable production parser and prove the provider's
actual first-header shape, real sender-domain evidence, transport isolation,
redelivery normalization and durable operational controls separately.

## Offline one-message lifecycle proof (24 Dec 2026)

Run `node --test scripts/proofs/email-one-shot-metadata-local.test.mjs` after
`npm ci`. All 5 local Node tests passed (including 16 synthetic email invocations
through the locked Miniflare email handler and a disposable SQLite-backed
Durable Object), plus scoped ESLint and formatting. No deployable Worker
configuration or route, DNS, production credentials, application access, actual
email or provider call. The inline handler and private stub exist only in the
test process; synthetic bindings do not establish direct MX provenance.

- Exact-size bounded stream read (64 KiB maximum) handles valid chunks,
  rejects declared-size mismatch, non-byte chunks and bad size before
  admission, and propagates an I/O failure. The body is only transient bytes.
- Exact synthetic recipient, envelope sender, single From and unique fixture
  Subject are independently checked. The limited fixture recognition examines
  the first Authentication-Results only; a synthetic failure denies, an
  unsupported/missing result may record a single terminal
  `authentication_unavailable` diagnostic for the exact challenged fixture
  but rejects the message, never indicating a domain pass. The earlier #109
  parser matrix remains separate; neither is a live parser.
- Three concurrent challenged invocations create exactly one atomic SQL marker.
  A subsequent different raw message cannot overwrite or add a row.
  Only singleton, bounded outcome, mailbox_verified=0, synthetic time and
  expiry are persisted. No sender, recipient, subject/challenge token,
  Message-ID, message body, raw MIME/hash or auth header is persisted or sent
  to the object. An unavailable outcome cannot be upgraded by another message.
  Rejected unauthorized input creates no record. The outer HTTP handler's
  read, write and alarm paths all return 404; only a private test stub inspects
  this fixture's SQL store.
- The admission deadline is immutable fixture configuration (30 minutes);
  a cleanup alarm is scheduled before inserting the terminal marker, with
  logical retention of at most the intended 24-hour window subject to alarm
  delivery. An early callback preserves evidence. On restart at the synthetic
  admission deadline, no additional marker is created. The harness explicitly
  invokes the real DO alarm method using a clock advanced past retention, rather
  than waiting 24 hours; rows and scheduled alarm clear and no accepted row
  is resurrected even after cleanup. The disposable local persistence is
  removed on exit. Actual provider alarm timing, retries, PITR deletion and
  SMTP outcomes are not verified; local simulator HTTP 200 is not SMTP
  acceptance. This is a one-message intake cap, not production redelivery
  deduplication.

## Minimum isolated operational smoke proposal

No authorization follows from the local proof. Before provisioning, obtain
owner confirmation that the selected separate apex (prefer the conditional
rootwise.site candidate) is owned, has no inbound or outbound mail usage
(including implicit MX), and may be inspected. Perform read-only authoritative
and account-level DNS/route/plan preview. The exact reviewed rootwise-only
[Email Routing records](https://developers.cloudflare.com/email-service/configuration/domains/#routing-records)
would include the Cloudflare-generated MX set, SPF TXT and routing DKIM TXT;
stop on existing records or usage requiring changes, conflicting routes, unknown
cost or any Eventnexus apex/Resend change. Do not assume the public no-MX
observation authorizes onboarding. Preserve a safe before/after record snapshot
outside the repo, without publishing unrelated settings or secrets.

After reviewing an exact deployable **smoke-only** candidate and actual MX
preflight, separately ask the owner to approve only the planned DNS additions,
one isolated Worker and new private SQLite Durable Object namespace, and one
literal random 128-bit challenge recipient. Disable workers.dev and preview URLs
explicitly, use no public HTTP routes/service bindings and no outgoing email
bindings. There must be no catch-all, and no credentials for Resend, Supabase or
any application. Inspect the terminal metadata using Cloudflare
[Data Studio](https://developers.cloudflare.com/durable-objects/observability/data-studio/)
only with appropriate Worker Editor access and bounded read-only SQL, not a
public inspector or writes; the UI queries the isolated SQL store and audits
the operator query. Do not deploy the local test fixtures as a Worker.

Verify free plan quota headroom before the smoke; the documented [Worker limits](https://developers.cloudflare.com/workers/platform/limits/)
include 10 ms CPU and 100,000 requests/day on Free, while [DO limits](https://developers.cloudflare.com/durable-objects/platform/limits/)
include shared 5 GB storage across Free SQLite objects. Stop on quota or
CPU failure; no paid upgrade. Keep a fixed 30-minute admission window and
one terminal marker, no personal message content storage. For genuine transport
evidence, separately approve one owner-controlled email to the exact literal
route with a unique random ASCII challenge subject and no sensitive body.
The provider's [Activity log](https://developers.cloudflare.com/email-service/observability/logs/)
shows per-message routing and SPF/DKIM/DMARC outcomes, so verify the exact
route, time, challenge, provider outcome and the corresponding isolated
terminal marker. Unsupported real header syntax is an unavailable result, not
an excuse to weaken the parser or resend.

Privacy/retention: [Email Routing analytics](https://developers.cloudflare.com/email-service/observability/metrics-analytics/)
include sender/recipient/subject/Message-ID metadata and a documented 31-day
retention window; [SQLite storage PITR](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)
can expose previous stored data within 30 days. Warn the owner before the test;
do not claim a logical delete immediately erases provider backups or event
metadata. Use only a synthetic non-sensitive subject and no private body.
The isolated DO stores only the bounded marker, never message or identity data;
avoid logging raw message data or challenge token.

On completion/failure, disable the exact test route first; verify catch-all
remains absent/off. Record the bounded result and perform only separately
authorized logical cleanup and disposal of the new test resources. The
[disable routing API](https://developers.cloudflare.com/api/email-routing/methods/disable/)
removes managed routing records. Use it for the separate apex only if routing
was previously off, the owner authorized rollback, and the exact affected
records are the newly created set. Otherwise stop and obtain a specific
rollback decision, rather than disable an existing service. Remove only
approved new resources, verify the apex snapshots and public DNS again
after TTL. No Eventnexus apex MX/SPF/DKIM change, normal Reply-To change,
customer email, inbound/customer-send activation or app data writes are
part of this test.

## Owner-gated operational sequence

1. Read-only preflight: verify current authoritative DNS and provider mail
   use, selected isolated domain ownership, nameserver status, existing MX,
   SPF, DKIM, DMARC, routes, catch-all, plan, limits and existing sender/receipt
   configuration. Save non-secret before snapshots. Confirm the proposed domain
   has no existing mail use with owner, and prove exact isolated DNS change
   set with rollback. Stop if preview proposes Eventnexus apex changes, affects
   normal mail, requires new paid service, or ownership/usage is unclear.
2. After independent code review and all local synthetic proof gates pass,
   separately request owner permission for exact isolated domain DNS changes,
   isolated Worker deployment and a single literal routing rule. Not authorized
   by this document. Test-only storage must have explicit retention period,
   byte/row/CPU limits, restricted administrative inspection, no public
   read/write, no outgoing capability, no production service-role access and
   no project/status/customer-mail writes. Verify all boundaries before an email
   test. No production event or customer data may enter the fixture store.
3. After successful configuration and read-only before/after comparison of
   Eventnexus apex MX/SPF/DKIM, existing Resend outgoing and signed receipts,
   separately request one agreed owner-controlled test message to the exact
   isolated recipient. Confirm the real `email()` invocation originated via
   that direct receiving MX, inspect only necessary ordered header evidence,
   verify the expected domain-level decision, one isolated durable record and
   unchanged application rows/normal mail pipeline. Report this strictly as
   one production-like transport proof, not mailbox identity, routing of
   customers, retry behavior or full production acceptance. Further adversarial
   SMTP tests, retry tests and any retention cleanup requiring writes need
   specific approval.
4. Stop test traffic on completion/failure. Verify no remaining enabled
   test route or customer Reply-To change after the separately approved
   rollback/cleanup, preserve prior evidence and record exact DNS/config
   differences. Do not turn on automated inbound, general sending, or replay
   prior accepted/unknown test messages. Keep the manual-only fallback until
   the remaining operational gates and separate release approval are complete.

## Isolated smoke Worker candidate (24 Dec 2026)

The separate configuration at `scripts/proofs/direct-mx-smoke/wrangler.json`
is **inert by default**. It is not referenced by the application deployment
configuration. Its only binding is a new private SQLite Durable Object.
There are no public Worker or preview URLs, HTTP routes, service bindings,
mail-send binding, production credentials or app database access. The handler
always returns HTTP 404. The local simulator's unsafe trigger endpoint exists
only in the test harness and is not included in the deployed Worker.

Do not deploy yet. First complete the account-level DNS/route/plan preflight,
verify the chosen Worker name and namespace are unused, and review the exact
deployment configuration. Before the separately approved single mail test,
use a new random 128-bit lowercase hex value for the literal recipient
`proof-<value>@rootwise.site` and matching ASCII subject
`ADM-006 proof <value>`. Set the exact owner-controlled sender and one fixed
13-digit UTC epoch-millisecond admission start in private test configuration
only (never commit these values); arm only the reviewed new Worker.
Admission is limited to 30 minutes from the fixed start, and logical metadata
retention ends 24 hours after that start. Never re-arm or change the start
on an existing namespace. No catch-all is allowed.

The handler validates the envelope, one exact author and challenge subject,
a 64 KiB MIME bound and 16 KiB ASCII header bound. It supports a restricted
single-mailbox display phrase (including a common encoded-word shape), not a
general MIME parser; unsupported or ambiguous syntax must not be accepted.
Only the first ordered Authentication-Results field is considered, using
the strict #109 auth grammar. The only persisted outcomes are
`provider_domain_candidate` and `authentication_unavailable`; the former is
only a candidate until genuine direct MX provenance is independently verified.
The latter is explicitly rejected as SMTP traffic. Neither verifies a
mailbox, grants authority or triggers an application action. An explicit
domain authentication failure or malformed/ambiguous sender is rejected
without recording. The singleton row has exactly five metadata columns:
singleton, outcome, mailbox_verified (always 0), recorded_at and expires_at.
No address, raw MIME, subject, Message-ID, token, body or raw hash is stored.
There is no application-accessible inspection or deletion endpoint.

Inspect only that private marker via read-only Data Studio with existing
appropriate permissions. Compare provider routing evidence independently;
the provider may retain message metadata and SQLite historical storage as
described above. The real provider alarm firing time, parser compatibility
with real headers, and SMTP behavior are not established by the local
simulator. Disable the literal route first after the one authorized test,
verify it is disabled, then follow the separate cleanup/rollback gates.

Local verification on the exact candidate: five synthetic test suites passed (all 65 tests across the new candidate and the two earlier proof suites passed),
including actual local email dispatch into the exact Worker, restart,
concurrent one-shot admission, absence of public HTTP routes, private SQLite
metadata readback, the unavailable terminal outcome, closed window and
negative author/envelope/header cases. Readback uses a disposable local
database opened read-only after the simulator is stopped, not an inspection
handler. The Wrangler dry-run bundles the separate configuration with only
the private binding and blank disabled variables. No actual provider, DNS,
SMTP, production data or email changes. The test is added to hosted CI
quality gates; canonical CI must still pass.
