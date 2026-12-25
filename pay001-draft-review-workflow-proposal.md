# PAY-001: admission and independent review decision required

Status: technical proposal for owner review, not a released authority or retention
policy. The default-off composer uses the existing fenced writer only. A successful
write creates an **unknown** attestation and cannot issue a quote or unlock its
history. A generic unavailable state does not establish that a draft exists.

## Owner decision: commercial confirmation only (25 Dec 2026)

The owner selected a distinct personal commercial confirmation, with audit and
no confirmation authority for ordinary admins. A default-off candidate now
provides an explicitly provisioned owner identity, exact current minted draft
projection for that owner and atomic confirmation of the reviewed immutable
draft version. The owner may acknowledge their own commercial content. This
is not an attestation that the draft was never disclosed, issued or accepted;
it does not alter retention classification, normal read/write eligibility,
hold status, issuance, actual deletion or accounting. The independent evidence
and legal/accountant policy below remain separate. No real owner assignment
or operational activation has been performed.

## Owner decision: internal working revisions only (25 Dec 2026)

The separately default-off working lane permits the currently provisioned owner
to explicitly admit a coherent new/reviewed project/lead without prior
admission, history or pending intent. Each immutable working draft has
transactional application-origin evidence, remains legally unknown, and needs
its own owner commercial acknowledgement before the next internal revision.
Ordinary admins and previous normal writer/read/confirmation routes do not
gain access. No historical enrollment or classification backfill, and a
missing origin, stale owner epoch, hold, external fact, restriction or
changed association denies. App origin proves only this application path;
it does not establish external non-disclosure, acceptance, issuance or
eligibility for deletion. The following legal/retention evidence workflow
and accountant/owner decisions remain separate; no production activation.

## Recommended smallest operational workflow

1. **Explicit named role provisioning.** The owner separately approves who acts
   as admission/review authority and which projects they may cover. An ordinary
   admin, service-role key, draft creator, project assignee, browser, or caller
   parameter cannot grant or assume this authority. Start with a separate named
   reviewer identity, denied by default, verified through current authenticated
   server identity and active assignment. Account access, revocation and
   recovery must be explicit. The owner must designate an alternative reviewer
   if they create the draft themselves. A single-person override is not implied.
2. **Admission.** An authorized reviewer creates an open admission for the
   current exact project/lead with server-minted generation; no enrollment from
   a client-submitted UUID, stale association, unreviewed migration or existing
   quote history. Reassociation, closure or restriction invalidates the old
   generation under the same lock order. Never silently reclassify old rows.
3. **Review.** Authorized reviewer views only the exact pending immutable draft
   in a dedicated restricted review queue, not the normal history read RPC.
   Review must identify exact project, current lead, generation, immutable draft
   version, writer actor, and current review revision. Reviewer must be different
   from the writer and attest only when independently evidenced never issued,
   never externally disclosed, and never accepted. Unknown/external/accepted/
   issued, incomplete evidence or any documented hold must remain unavailable
   and block normal next-version creation. Existing rows without minted
   provenance cannot be retrospectively certified by convenience.
4. **Hold.** Authorized restrictive decision can block a draft or generation
   immediately. Overdue review does not expire a hold. Releasing a hold needs a
   separately authorized, independently recorded decision and current reviewed
   evidence; release never automatically certifies unknown/externally exposed
   material. Exact stale or concurrent review/hold/admission changes fail closed.
5. **Audit.** Private append-only decision records bind actor, capability,
   project/lead/generation, exact immutable version, prior and resulting
   review revisions, coded decision/reason, database timestamp and approved
   evidence reference. Do not copy scope, price, recipient or free-text client
   details into operational logs or replay receipts. No direct service-role or
   ordinary admin control-table writes. Audit/backup retention and any necessary
   actor pseudonymization, evidence-reference retention and deletion handling
   must be separately reviewed before production use.

## Required owner decisions

- Name the distinct reviewer(s) and scoped authority, including independent
  reviewer coverage if the owner authors drafts; choose who can provision,
  revoke and release documented holds.
- Confirm what evidence is sufficient to attest never-disclosed/unissued/
  unaccepted. A button or creator assertion alone is not evidence; distinguish
  internal drafts from external email/phone/off-platform acceptance.
- Approve information access for reviewer work queue and exact audit metadata,
  case/deletion/hold and review procedure, retention boundaries and recovery
  (accountant/legal input for financial and issued evidence). Do not choose a
  new legal retention term here.
- Confirm separate issuance, quote acceptance, invoice-number/tax/accounting
  and payment rules with accountant. No actual settlement or debt follows
  from saving an internal draft.

## Technical acceptance gate

Before enabling: prove named reviewer grant and revocation, actual Auth-to-
server principal derivation and independent DB recheck; ordinary admin/
writer/outsider denied; service route cannot invent principal or reviewer
entitlement; no self-certification; exact generation, association, version,
writer and reviewed revision; approval/hold race and actor-revocation race;
no historical backfill; malformed or unknown evidence fails closed; append-only
decision and control-state mutation atomic with rollback; only minimal data in
review queue; no public/client credential, email, issuance or payment path.
Retain existing both-gates-off behavior and exact cleanup holds. Authorized
local synthetic fixtures alone are not authorization for real data or deployment.
