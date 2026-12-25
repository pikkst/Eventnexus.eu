"""Actual CLI rehearsal; called only inside independently proven owned DB.

No production selection, role mutation or external DDL. The test owns a
separate fixture database whose teardown remains the caller's responsibility.
"""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/releases"))
from pay001_release import (Blocked, BUNDLE_NAME, FIXTURE_VERSION, canonical, catalog,
    descriptor, exact_bundle, fixture_url, generate_workdir, isolated_cli_env, ledger, load_manifest,
    local_plan, release_files, sha, verify_catalog, verify_workdir)

SUCCESSOR = ("20990101000001", "pay001_rehearsal_successor", b"SELECT 1;\n")


def rejects(action, expected):
    try:
        action()
    except Blocked as exc:
        if expected not in str(exc):
            raise
    else:
        raise AssertionError("Unexpected preflight acceptance")


def verify_release_acceptance(sql, read_sql, database, oid, cli, port=54330):
    m = load_manifest()
    record = descriptor(m, FIXTURE_VERSION, fixture=True)
    approved = sha(canonical(record))
    bundle = exact_bundle(m)
    # Model observed production ACL exactly in synthetic DB only. Canonical
    # source baseline may grant a narrower subset than managed Supabase.
    sql("GRANT ALL ON public.profiles,public.projects,public.project_messages,public.project_leads TO service_role;")
    sql("REVOKE ALL ON public.project_leads FROM PUBLIC,anon,authenticated;")
    verify_catalog(m, catalog(read_sql))
    sql("CREATE SCHEMA supabase_migrations; CREATE TABLE supabase_migrations.schema_migrations(version text PRIMARY KEY, statements text[], name text);")
    for row in m["historical"]:
        v, name = row["version"], row["name"]
        sql(f"INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES('{v}','{name}',ARRAY['synthetic ledger marker, not historical DDL']);")
    def history():
        # Synthetic rows only, not production statements.
        return read_sql("SELECT md5(string_agg(version||'|'||name||'|'||statements::text,E'\\n' ORDER BY version)) FROM supabase_migrations.schema_migrations WHERE version<'2099';")
    before = history()
    def plan(**changes):
        args = dict(manifest=m, record=record, approved_sha=approved, bundle=bundle,
                    sql=read_sql, database=database, oid=oid, port=port, cli=cli)
        args.update(changes)
        return local_plan(**args)
    assert plan() == [f"{FIXTURE_VERSION}_{BUNDLE_NAME}.sql"]
    rejects(lambda: plan(approved_sha="0"*64), "Unapproved")
    rejects(lambda: plan(bundle=bundle+b"\n"), "Bundle changed")
    rejects(lambda: plan(oid=oid+1), "identity mismatch")
    rejects(lambda: plan(database="postgres"), "fixture target")
    # Actual catalog drift and ledger drift in owned empty fixture, restoring
    # exact synthetic metadata between cases.
    sql("ALTER TABLE public.projects ADD COLUMN fixture_drift text;")
    rejects(plan, "catalog/ACL")
    sql("ALTER TABLE public.projects DROP COLUMN fixture_drift;")
    sql("GRANT SELECT ON public.profiles TO authenticated;")
    rejects(plan, "catalog/ACL")
    sql("REVOKE SELECT ON public.profiles FROM authenticated;")
    v = m["historical"][-1]["version"]
    sql(f"UPDATE supabase_migrations.schema_migrations SET version='20261223164832' WHERE version='{v}';")
    rejects(plan, "ledger mismatch")
    sql(f"UPDATE supabase_migrations.schema_migrations SET version='{v}' WHERE version='20261223164832';")
    sql("INSERT INTO supabase_migrations.schema_migrations(version,name) VALUES('20261223164833','fixture_unknown');")
    rejects(plan, "ledger mismatch")
    sql("DELETE FROM supabase_migrations.schema_migrations WHERE version='20261223164833';")
    sql("CREATE SCHEMA eventnexus_billing_private;")
    rejects(plan, "partial")
    sql("DROP SCHEMA eventnexus_billing_private;")
    files = release_files(m, record, bundle)
    with tempfile.TemporaryDirectory(prefix="pay001-release-acceptance-") as tmp:
        tmp = Path(tmp)
        home = tmp / "home"
        home.mkdir()
        work = tmp / "work"
        generate_workdir(work, files)
        # Test-only fixed target, no reusable apply entry point. Explicitly
        # guarded by caller's physical endpoint and unique DB identity.
        url = fixture_url(database, port)
        env = isolated_cli_env(home)
        def apply_local(expect_success):
            out = subprocess.run([cli, "migration", "up", "--yes", "--workdir", str(work), "--remote="+url],
                                 cwd=work, env=env, capture_output=True, text=True, timeout=45)
            if (out.returncode == 0) != expect_success:
                raise RuntimeError("Unexpected isolated CLI apply outcome: " + out.stderr)
            return out
        bfile = work / "supabase/migrations" / f"{FIXTURE_VERSION}_{BUNDLE_NAME}.sql"
        failed_bundle = bundle+b"\nSELECT 1/0;\n"
        failed_files = dict(files, **{bfile.name: failed_bundle})
        bfile.write_bytes(failed_bundle)
        verify_workdir(work, failed_files)
        failed = apply_local(False)
        verify_workdir(work, failed_files)
        assert "division by zero" in failed.stderr.lower()+failed.stdout.lower()
        assert read_sql("SELECT to_regnamespace('eventnexus_billing_private') IS NULL;") == "t"
        assert len(ledger(read_sql,record)) == 16 and history() == before
        bfile.write_bytes(bundle)
        verify_workdir(work, files)
        apply_local(True)
        verify_workdir(work, files)
        assert history() == before
        assert len(ledger(read_sql,record)) == 17
        assert plan() == [] and plan() == []
        assert plan(successor=SUCCESSOR) == [f"{SUCCESSOR[0]}_{SUCCESSOR[1]}.sql"]
        assert plan(successor=SUCCESSOR) == [f"{SUCCESSOR[0]}_{SUCCESSOR[1]}.sql"]
        sql("UPDATE eventnexus_billing_private.quote_working_activation SET enabled=true;")
        rejects(plan, "gates/data/ACL")
        sql("UPDATE eventnexus_billing_private.quote_working_activation SET enabled=false;")
        sql("REVOKE EXECUTE ON FUNCTION public.read_working_quote(uuid,uuid,uuid) FROM service_role;")
        rejects(plan, "function body/signature/service ACL")
        sql("GRANT EXECUTE ON FUNCTION public.read_working_quote(uuid,uuid,uuid) TO service_role;")
        # Exact descriptor must bind actual recorded statement digest.
        sql(f"UPDATE supabase_migrations.schema_migrations SET statements=ARRAY['synthetic corruption'] WHERE version='{FIXTURE_VERSION}';")
        rejects(plan, "ledger mismatch")
        assert history() == before
    print("PASS dedicated release planner: exact actual CLI bundle, injected rollback, two no-op and two successor plans, drift/target/hash rejection")
