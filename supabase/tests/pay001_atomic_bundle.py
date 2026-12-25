"""Exact six-source billing release rehearsal; no connection or production entry point."""
import subprocess

PRECONDITION = """DO $bundle$
BEGIN
  IF to_regnamespace('eventnexus_billing_private') IS NOT NULL
    OR to_regprocedure('public.cleanup_expired_project_leads(timestamp with time zone,integer)') IS NOT NULL
  THEN RAISE EXCEPTION 'PAY-001 release requires absent billing schema'; END IF;
END $bundle$;
"""
POSTCONDITION = """DO $bundle$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_activation WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_write_activation WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_owner_authority WHERE singleton AND NOT enabled AND actor_id IS NULL)
    OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_working_activation WHERE singleton AND NOT enabled)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_working_admissions)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_working_origins)
    OR has_function_privilege('service_role','public.record_project_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)','EXECUTE')
    OR has_function_privilege('service_role','eventnexus_billing_private.record_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)','EXECUTE')
  THEN RAISE EXCEPTION 'PAY-001 release postcondition failed'; END IF;
END $bundle$;
"""


def exact_bundle(paths):
    if len(paths) != 6 or any("pay001" not in p.name for p in paths):
        raise RuntimeError("Unexpected six-migration bundle")
    bodies=[]
    for p in paths:
        raw=p.read_text()
        # The approved sources each have exactly one top-level outer wrapper.
        # Remove those boundaries only; no rewriting statements or role grants.
        if not raw.startswith("BEGIN;\n") or not raw.endswith("\nCOMMIT;\n") or raw.count("\nCOMMIT;")!=1:
            raise RuntimeError("Unexpected migration transaction boundaries")
        bodies.append(raw[len("BEGIN;\n"):-len("COMMIT;\n")])
    return PRECONDITION+"\n".join(bodies)+POSTCONDITION


def verify_atomic_bundle(sql, migrations, verify):
    absent="SELECT to_regnamespace('eventnexus_billing_private') IS NULL;"
    verify(sql(absent),"t")
    bundle=exact_bundle(migrations)
    sql("BEGIN;\n"+bundle+"ROLLBACK;")
    verify(sql(absent),"t")
    try:
        sql("BEGIN;\n"+bundle+"SELECT 1/0;\nCOMMIT;")
    except subprocess.CalledProcessError as error:
        if "division by zero" not in (error.stderr or ""):
            raise
    else:
        raise AssertionError("Atomic release injected failure did not fail")
    verify(sql(absent),"t")
    print("PASS exact six migration atomic bundle success/rollback and injected failure, no partial schema or legacy raw grant")
