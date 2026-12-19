# Admin project storage (ADM-007)

- `public.projects` stores a project linked to an optional lead. The lead can be
  detached on deletion without deleting the project.
- `public.project_messages` belongs to a project. Project deletion cascades to its
  stored messages.
- Both tables have row-level security and deny direct access to `anon` and
  `authenticated`, including a signed-in user whose application profile is admin.
  The service role has read and write privileges. Any future API must verify the
  application admin role before using it.
- Applying these migrations alone does not create projects from leads, expose a
  dashboard, enable status changes, or send messages.

CI runs the rolled-back synthetic fixture in
`supabase/tests/test_13_admin_project_schema.sql` after applying the full
migration chain to an isolated local database. No hosted database credentials
are required. Before any separately approved production migration, reconcile the
hosted migration history with the repository; do not replay already applied SQL.
