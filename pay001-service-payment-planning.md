# PAY-001 - First service payment planning

Status: owner selected project-based invoice accounting on 24 Dec 2026. Production, invoice issuance, specific customer terms, and payment-provider activation remain unapproved. Prepared on 24 Dec 2026 against main `46b11c92ccaf4e7464bf913747ce0a976012a5c9`.

## Task description

Select the first direct EventNexus service payment workflow before adding payment code. The current website qualifies bespoke projects; the admin workspace manages inquiries, accepted projects, status, internal estimates and messages. The repository has no payment ledger or client payment portal. `projects.project_value_estimate` is a private mutable estimate, not an accepted quote, invoice, or amount due. Preserve this distinction.

## User story

As the EventNexus owner, I want to issue an agreed project price and reconcile payment without confusing an estimated budget with an obligation or introducing fixed platform costs. As a client I want a clear scope, price, currency, due date, payment and refund terms before I commit.

## Selected first slice (owner decision)

The owner selected project-based accounting and invoices, not a public marketplace or generic buy button. EUR is the proposed first currency; actual invoice terms, amounts, tax treatment and refund policy are not yet confirmed. The owner approves a project-specific quote/milestone and issues it through the existing accounting process; the admin workspace can later track a payment reference and verified settlement. This approach supports varied project scope without assuming a standard product price. A fixed-price discovery package could instead be piloted when the exact deliverable, price, cancellation and fulfillment policy are defined. No product, deposit percentage, tax setting, customer invoice, charge or payment account is approved by this document.

| Option                             | Suitable use                                                                    | Costs and tradeoffs                                                                                                                                                   |
| ---------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Existing invoice and bank transfer | Negotiated B2B project or milestone                                             | No additional payment-provider integration required; bank/accounting costs and manual reconciliation depend on the existing arrangements.                             |
| Stripe-hosted Checkout             | Fixed-price, clearly defined service or exact accepted quote                    | Standard EEA card fee advertised as 1.5% + EUR 0.25; no fixed standard payment subscription. Requires verified payment events and separate invoice/receipt treatment. |
| Stripe Invoicing Starter           | Project-specific invoice with hosted payment page, reminders and reconciliation | Advertised 0.4% per paid invoice in addition to applicable payment-processing costs; adds a provider-managed invoice lifecycle.                                       |

Illustrative standard EEA card fee on EUR 100: EUR 1.75, plus EUR 0.40 if the paid invoice add-on applies; on EUR 1,000: EUR 15.25, plus EUR 4.00 for that invoice service. Fees vary by payment method, account terms, currency, refunds and disputes; these are not an offer or approval of fees. Verify account-specific pricing before selection. No subscription or paid add-on without owner approval. Do not mix Krunditark or SnapyCall payment records or credentials into EventNexus.

Provider references (reviewed 24 Dec 2026): [Stripe Estonia pricing](https://stripe.com/en-ee/pricing), [local payment method pricing](https://stripe.com/en-ee/pricing/local-payment-methods), [invoice lifecycle/API](https://docs.stripe.com/api/invoices/object), [Checkout fulfillment](https://docs.stripe.com/checkout/fulfillment), [currency minor units](https://docs.stripe.com/currencies). Invoice/Tax and accounting treatment require current owner/accountant confirmation before implementation; do not assume VAT status, tax rates, refunds or consumer cancellation terms from old project notes.

## Proposed implementation boundaries after approval

1. Owner-controlled quote: immutable version, project and customer binding, approved scope, amount in integer minor units, currency, due date, tax treatment snapshot and payment terms. Separate accepted quote from internal estimate and prevent overbilling or accidental reuse. Require explicit quote approval before invoice issue/checkout creation.
2. Separate service-only payment records: tenant/project identity, approved quote version, amount/currency, provider/account/live-or-test identity, provider reference, idempotency key and state. No card numbers, CVV, raw bank credentials or private keys in application logs or Git. Separate money states (issued/open, processing, settled, failed, cancelled, partially/refunded, disputed) from project status and fulfillment; a client redirect or admin edit cannot prove settlement.
3. If a hosted provider is approved: server-side API and scoped credentials; create a durable intent before provider dispatch, reuse stable idempotency key across uncertain response, verify signed raw webhook, validate account/mode/reference/amount/currency against stored intent, atomically deduplicate event and settlement, reconcile ambiguous events without charging again. Keep unmatched/invalid events quarantined. No automated customer messaging or provider write until explicit release.
4. For bank-transfer invoicing: exact invoice reference and amount; record reconciliation only against verified bank/accounting evidence using an admin-only audited operation; distinguish partial payments from settlement and preserve historic corrections. No payment initiation from the app.
5. Admin UI shows accepted quote, amount due, paid, refunded, outstanding and timestamp/source of settlement; no project status transition solely on a payment event. Test-only feature flags default off, private service-role operations and protected reads; public customer portal and marketplace/payout/escrow excluded. Existing Resend receipt and inbound gates undisturbed.

## Acceptance criteria

- Owner selects direct bespoke invoice or fixed-price pilot; confirms first product scope, client type, currency, amount/pricing model, due date/terms, tax/invoice/refund ownership, and exact settlement/fulfillment condition.
- Document provider/account choice or no-new-provider option, verified account pricing and any material costs. No paid plan assumed.
- Review separate quote, payment and status contract with immutable monetary values and test-only isolation, authorization, retries, duplicate/out-of-order webhook events, malformed/mismatched event, partial payment, refund and dispute paths. Define reconciled evidence for settlement separately from fulfillment.
- Subsequent implementation has synthetic/isolated migrations and end-to-end testing, explicit production approval, and no live charge, real invoice or payout during development. Existing ADM-006 configuration and protected admin operations unchanged.

## Definition of done

The owner has selected the direct project-based invoice direction. Specific terms and accounting treatment still require approval; the contract can be tested using synthetic fixtures, but this checkpoint does not close Phase 4 or authorize issuing invoices, recording live settlements or activating payments. Future customer portal, freelancer payments, escrow, marketplace compliance, third-party payouts and subscription billing remain separate tasks.

**EST:** 1 SP planning; subsequent implementation estimated after scope approval.

**RT:** CTO review and owner/accountant confirmation pending.

**QA:** Synthetic contract proof only: 12 focused Node tests passed locally (exact cents, owner/quote version binding, bounded milestone allocations, duplicate invoice or evidence, partial/settled/uninvoiced distinction, overpayment, malformed and unknown records). CI will run the same proof. No app imports, persistence, real verification, invoice issue, refund/dispute handling or provider/monetary operations.

## Private draft persistence checkpoint (24 Dec 2026)

The follow-up migration introduces immutable internal EUR draft versions only. It binds the project and current inquiry, rejects stale expected versions and conflicting intent replay, records the server-verified administrator, and creates no debt or accepted quote. The private schema is not part of the Data API exposure configuration. The service role can read but cannot directly mutate draft records; a private security-definer writer with an empty search path and live administrator check is invoked through a service-only public invoker wrapper. Existing project estimates and status transitions are untouched.

Offline QA: all 18 exact base migrations and the candidate migrated into PGlite 0.6.4 (PostgreSQL 19 WASM, simulated Supabase auth roles). The exact SQL fixture passed and left zero drafts. This is not a full Supabase stack, actual concurrent sessions, production deployment, or accounting authorization. The exact merged main [CI 51537349456](https://github.com/pikkst/Eventnexus.eu/actions/runs/51537349456) passed all three jobs. Before activation, review retention and lead/project deletion compatibility: restrictive foreign keys preserve draft history instead of silently cascading deletion. A controlled redaction/deletion policy is still required. The next slice is the protected draft read and admin interface; acceptance, binding price/terms, external invoice references, refund/credit-note reconciliation and settlement are separate.

## Lead cleanup compatibility guard (24 Dec 2026)

The existing lead expiry script performs a single DELETE for all leads older than the configured cutoff (default 1,095 days). A single RESTRICT-linked draft makes that operation roll back, including unrelated eligible leads. The synthetic fixture reproduces the exact foreign-key failure, then verifies one held old lead, two unquoted old leads (one without a project), one at the cutoff, unchanged existing project/mail relationships, and exact/cross-project replay. The guard keeps the existing lead cutoff and foreign keys, limits the existing cleanup operation to unquoted expired rows in batches, locks project and lead rows without waiting on active writers, and rechecks the current association and quote evidence before deletion. A held lead never counts as successfully expired. The new service-only invoker RPC emits aggregate counts, and the script returns nonzero for partial/held/unknown results; it never falls back to the old unguarded DELETE. Deploying the script requires its migration to be present, but neither deployment nor running a live cleanup is authorized by this code.

This is containment, not a lawful retention resolution for quote-linked leads. Production quote table and writer were absent at the read-only 24 Dec checkpoint, and a production cleanup schedule was not established. Do not enable actual draft recording/UI until there is an owner-approved controlled deletion or redaction policy for unissued drafts, including deletion requests, version/replay treatment after purge and any related personal data in free-text scopes and other project records. Keep accepted/issued quote, invoice, credit-note and verified settlement records under a separate immutable accounting contract with accountant-confirmed retention and issue channel. Existing project lead detachment, manual-reply cascade and project-message retention are unchanged; this does not establish full privacy deletion across all tables.

Verification: six targeted runner tests passed locally. The 19 exact base migration blobs plus this additive migration and both rollback fixtures passed on PostgreSQL 17.12 in isolated single-user mode and PGlite 0.6.4 with simulated Supabase roles, leaving zero synthetic leads and drafts. The concurrent CI fixture covers writer-first, cleanup-first and uncommitted project creation; it is wired for the disposable Supabase CI database only and was not executed locally because socket creation is disallowed. Require the exact candidate CI result and a separate expiry/redaction acceptance before activation.
