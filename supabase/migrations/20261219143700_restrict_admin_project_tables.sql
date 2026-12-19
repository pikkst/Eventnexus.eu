-- These tables are accessed only by the backend after an admin role check.
-- Keep RLS as a second boundary; do not rely on Supabase default grants.
REVOKE ALL PRIVILEGES ON TABLE public.projects, public.project_messages
  FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.projects, public.project_messages
  TO service_role;
