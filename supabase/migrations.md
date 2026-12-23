# Supabase Migrations

This directory contains versioned database migrations for the Eventnexus Supabase project.

## Structure

```
supabase/
  migrations/
    202508120001_create_profiles.sql
    202508120002_create_admin_users.sql
    202508120003_create_project_leads.sql
    202508120004_create_webhook_events.sql
  tests/
    profiles_rls_test.sql
    test_08_anon_cannot_read_leads.sql
    test_09_anon_cannot_insert_leads.sql
    test_10_auth_cannot_read_leads.sql
    test_11_auth_cannot_update_leads.sql
    test_12_auth_cannot_delete_leads.sql
  config.toml
```

## Local Development

### Prerequisites

- Supabase CLI v2.75.0 or later
- Docker (for local Supabase instance)
- Access to the remote Supabase project `yzsoczlghgcqitevamfo`

### Link to Remote Project

```powershell
supabase link --project-ref yzsoczlghgcqitevamfo
```

### Apply Migrations Locally

```powershell
supabase db reset
```

This creates a fresh local database and applies all migrations in order.

### Create a New Migration

```powershell
supabase migration new <description>
```

Edit the generated file in `supabase/migrations/`.

## Deployment

### Deploy to Production

**Never** edit previously applied migrations. Always create a new forward migration.

1. Create a new migration file locally:

   ```powershell
   supabase migration new <description>
   ```

2. Commit and push the migration to the repository.
3. After review and merge, apply pending migrations to the remote database:

   ```powershell
   supabase db push
   ```

4. Verify the migration applied successfully:

   ```powershell
   supabase migration list
   ```

### Existing production with divergent migration identities (22 Dec 2026)

The existing Eventnexus production ledger has historical aliases for the already
applied ADM-006 draft and delivery-lease migrations. Do not run blanket
`supabase db push` or history repair against it. First confirm the reviewed
migration content and actual schema for each alias, then prepare an exact,
owner-approved release plan for only the missing migrations. Preserve existing
roles, inquiry/project/message data, and the delivery/receipt feature flags.
The new ADM-002 server-only access migration is a forward fix compatible with
both the repository baseline and the observed legacy policy shapes. It is not
a request to replay old profile migrations or open browser access.

Before considering a production change, compare the ledger and actual table,
column, function identity and grant metadata. The 22 Dec read-only audit found
these already-applied aliases (verify equivalent schema/content; version names
alone are not proof):

- `20261221161701` corresponds to repository
  `20261221151437_adm006_project_message_draft.sql`.
- `20261221174421` corresponds to repository
  `20261221161433_adm006_project_message_delivery_lease.sql`.

The candidate missing-migration sequence, subject to the live preflight and
explicit operator approval, is:

1. `20261221142912_admin_project_status_audit.sql` (verify the status revision,
   audit table and status RPC are absent).
2. `20261221203000_adm006_project_message_delivery_receipts.sql`.
3. `20261222000620_adm006_customer_send_confirmation.sql`.
4. `20261222164722_adm002_server_only_admin_profiles.sql`.

Keep the historical aliases intact. Do not repair migration history or broaden
role grants as a side effect of this plan. Keep a pre-change snapshot of the
schema/ACL evidence and counts, preserve original data, and verify exact post-
apply migration records, protected admin login, role lookup and disabled mail
gates before any further enablement. Reapplying a previously delivered draft is
not an acceptable smoke test.

The local rehearsal uses a disposable, unlinked PostgreSQL 17 database: apply
all prior repository migrations except the four candidate files, then
`supabase/tests/fixtures/adm002_legacy_upgrade_before.sql`, the four candidates
in the order above, and `adm002_legacy_upgrade_after.sql`. The fixture models
the observed legacy recursive policy shape, absent optional objects, and a
deliberate additional column grant (not a claim about production). It creates
synthetic profiles, a project, a saved draft and simulated acceptance, with
no mail provider access. Verify `profiles_rls_test.sql` and SQL admin tests
13–18 in the disposable database. Do **not** execute these fixtures on any
hosted or shared database.

#### Production application checkpoint - 22 Dec 2026

The operator explicitly authorized the four missing migrations listed above.
All four exact Git SQL files from main `649996a8c1beb07537a0300bcc93e68512fe7a81`
were applied individually in that order. The production API allocated new ledger
versions; these are aliases, not pending migrations:

| Repository version | Production ledger version | Migration                                | Blob                                     |
| ------------------ | ------------------------- | ---------------------------------------- | ---------------------------------------- |
| 20261221142912     | 20261222173820            | admin_project_status_audit               | e09a84e2938f23355a77330b8c9359d490946918 |
| 20261221203000     | 20261222173824            | adm006_project_message_delivery_receipts | d0589a99ddc7e20a2288f6abdc13cfc87ccb0647 |
| 20261222000620     | 20261222173828            | adm006_customer_send_confirmation        | 5dfe5a59319499adb6a157ac29205a102c5771c6 |
| 20261222164722     | 20261222173849            | adm002_server_only_admin_profiles        | 4ae480281e714dff0268f7bf26c906a90606867a |

Read-only postflight confirmed all four ledger rows, new RPCs with invoker
semantics and no anon/authenticated execution, RLS, no browser column/table
grants on the protected tables, the profile role trigger and removal of
recursive profile/admin membership policies. Prior draft and lease RPC body
hashes matched the tracked repository; the historical alias rows were preserved.
The approved test project and prior two messages/one accepted delivery stayed
intact, and customer eligibility, receipt and status-event counts remained zero.
The protected production project detail opened and the preview worked. No
settings or provider traffic were changed. Do not replay any of these six
aliased migrations; check metadata and migration identities before future releases.

#### ADM-005 tracking production checkpoint - 23 Dec 2026

The owner separately authorized the single tracking migration and one temporary
change to the existing internal test project followed by restoring its original
value. Exact reviewed main `e2c087ee27cef7b13d90a8ff04a562ec1cad2e7a`, CI
51189464429 (quality, clean migrations/RLS, E2E all success).

| Repository version | Production ledger version | Migration               | Blob                                     |
| ------------------ | ------------------------- | ----------------------- | ---------------------------------------- |
| 20261222220500     | 20261222230004            | adm005_project_tracking | 84678edb1d71b6c4080f9c0d49f00de8ffdc1a21 |

Preflight confirmed the tracking revision and RPC were absent; the existing
projects table had RLS, no anon/authenticated access, and server-role access.
Applied only this SQL once and confirmed the alias in the production ledger.
The RPC allows service-role execution only. The existing authenticated test
project showed the six input fields; the approved temporary next-action text
was saved and subsequently cleared through the real admin form. Postflight:
tracking revision 0 -> 2, next action restored to null, all other tracking
values unchanged, status new/revision 0, two saved messages and zero status
audit events before and after. No customer data changes or email/receipt flag
changes. The test project updated_at and tracking revision reflect the two
legitimate edits. Do **not** replay this alias or use blanket db push against
historical aliases.

### Baseline Reconciliation for Existing Environments

These baseline migrations represent schemas that previously existed as manual SQL scripts. On an environment where those scripts have already been applied, `supabase db push` will consider the baseline migrations pending and attempt to replay them. Unguarded objects such as `CREATE POLICY` can then fail because they already exist.

**Before running `supabase db push` on an existing environment:**

1. Verify that the remote schema matches the baseline migration definitions.
2. Mark each baseline migration version as applied in the migration history without replaying it:

   ```powershell
   # List applied and pending migrations
   supabase migration list

   # For each baseline version that is already present in the remote schema,
   # mark it as applied so future db push operations skip it.
   # Example for version 202508120001:
   supabase migration repair 202508120001 --status applied
   ```

3. After history is reconciled, continue with normal `supabase db push` for new migrations.

**Important:** Production should only be updated from reviewed and merged migrations. Do not apply uncommitted local migrations directly to production.

### CI Verification

Migrations are verified automatically in CI:

1. A fresh Supabase local database is started.
2. All migrations are applied with `supabase db reset`.
3. RLS tests are executed against the fresh database.

If CI fails, fix the migration locally and re-apply before pushing.

#### ADM-006 manual replies production checkpoint - 23 Dec 2026

The owner authorized the one exact #106 manual replies migration on green main
`1876d3b3a8bfdc78e016fc82eede36ff6fece57b`, CI 51375692483 all three jobs
successful. The application allocated a new ledger alias:

| Repository version | Production ledger version | Migration                     | Blob                                     |
| ------------------ | ------------------------- | ----------------------------- | ---------------------------------------- |
| 20261223152000     | 20261223164831            | adm006_manual_project_replies | 4b5de7b43e46ad9140e853b90593b379cf8b0689 |

Preflight confirmed the table and RPC were absent and the existing synthetic
project was linked to the expected test inquiry. Postflight confirmed the alias,
RLS, anon/authenticated SELECT and RPC EXECUTE denied, service-role INSERT allowed
and UPDATE denied. Existing one project and three outgoing messages were retained;
manual reply records were initially zero. Do not replay this migration. The
authorized manual-only flag and one successful production deploy a8593e1b
were verified, followed by one real internal reply recorded through the UI.
Postflight confirmed exactly one matching manual reply, one project and three
unchanged outgoing records. No email, inbound webhook, DNS, or customer-send
setting was changed.

## Rollback and Forward Fixes

### When a Migration Contains a Bug

**Do not edit the already-applied migration.**

Instead:

1. Create a new forward migration that fixes the issue.
2. Apply the new migration to all environments (local, staging, production).
3. Forward fixes remain part of the same ordered sequence everywhere.

If a pre-existing environment needs history reconciliation because it skipped the buggy migration, perform a controlled baseline repair operation so its migration history matches the canonical ordered chain. Do not manually apply selected SQL out of order.

### Example: Fixing a Trigger

If a trigger was created without a `DROP TRIGGER IF EXISTS` guard:

```powershell
supabase migration new fix_drop_trigger_before_create
```

In the new migration:

```sql
DROP TRIGGER IF EXISTS trg_example ON public.example_table;
CREATE TRIGGER trg_example
  BEFORE UPDATE ON public.example_table
  FOR EACH ROW
  EXECUTE FUNCTION public.example_function();
```

### Emergency Rollback

If a deployed migration must be reversed immediately:

1. Create a new migration that reverses the change.
2. Apply it to production with `supabase db push`.
3. Document the reason in the migration file header and the PR description.

## Migration Rules

- Migrations are immutable once applied to any environment.
- Each migration file has a timestamp prefix that determines order.
- Functions should use `CREATE OR REPLACE FUNCTION` to be safely repeatable.
- Triggers should use `DROP TRIGGER IF EXISTS` before `CREATE TRIGGER`.
- Indexes should use `CREATE INDEX IF NOT EXISTS`.
- Tables should use `CREATE TABLE IF NOT EXISTS`.
- RLS policies use `CREATE POLICY` (no `OR REPLACE`), so avoid duplicate policy names.
- Do not include secrets, API keys, or production data in migrations.

## Supabase CLI Reference

- `supabase init` - Initialize local Supabase project
- `supabase start` - Start local Supabase services
- `supabase stop` - Stop local Supabase services
- `supabase db reset` - Reset local database and apply all migrations
- `supabase db push` - Apply pending migrations to linked remote project
- `supabase migration new <name>` - Create a new migration file
- `supabase migration list` - List applied and pending migrations
- `supabase migration repair <version> --status applied` - Mark a migration version as applied in history
- `supabase db query --file <path>` - Execute a SQL file against the local database
