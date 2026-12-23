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
