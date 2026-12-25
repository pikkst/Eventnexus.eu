"""PAY-001 release identity and preflight-only planner (no apply command).

Production identity descriptors are review artifacts only. Local planner is
called from an independently verified, runner-owned disposable database.
"""
import argparse
import datetime as dt
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
MANIFEST_PATH = ROOT / "scripts/releases/pay001-release-manifest.json"
MANIFEST_SHA = "76c66fbeae3464b20a1c0960c5a54aaa350ee5917ede739dc4ed46c4d656a65e"
CLI_VERSION = "3.8.0"
BUNDLE_NAME = "pay001_atomic_internal_quote_release"
BUNDLE_STATEMENT_SHA = "c2e6d2bb5fd4d2768d2caef4e1830ae8f3fbdd606090a0b4a762d26f970cf75f"
POST_FUNCTION_SHA = "c79f4cf3fde86740397206013c0055b1b3f37f25f38a0a6e372a38c03a212f2b"
FIXTURE_VERSION = "20990101000000"
STUB = ("-- History identity only: NOT original DDL and NEVER replay.\n"
        "DO $$ BEGIN RAISE EXCEPTION 'history-only release manifest entry cannot execute'; END $$;\n")
FIXTURE_DB = re.compile(r"eventnexus_pay001_purge_[0-9a-f]{32}\Z")
VERSION = re.compile(r"[0-9]{14}\Z")
SAFE_NAME = re.compile(r"[a-z0-9_]+\Z")
PUBLIC_FUNCTIONS = (
    "admit_working_quote", "cleanup_expired_project_leads", "confirm_owner_quote_draft",
    "confirm_working_quote_draft", "mint_project_quote_draft_intent", "mint_working_quote_intent",
    "read_owner_quote_confirmation", "read_project_quote_drafts", "read_working_quote",
    "record_project_quote_draft", "save_fenced_project_quote_draft", "save_working_quote_draft",
)
PRIVATE_TABLES = (
    "project_quote_drafts", "quote_owner_authority", "quote_owner_confirmations",
    "quote_read_activation", "quote_read_admission", "quote_read_attestation",
    "quote_working_activation", "quote_working_admissions", "quote_working_origins",
    "quote_write_activation", "quote_write_pending",
)
GATES = ("quote_read_activation", "quote_write_activation", "quote_working_activation")
EMPTY = tuple(t for t in PRIVATE_TABLES if t not in (*GATES, "quote_owner_authority"))


class Blocked(RuntimeError):
    pass


def require(condition, reason):
    if not condition:
        raise Blocked(reason)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def canonical(data):
    return json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode()


def load_manifest(root=ROOT):
    raw = (root / "scripts/releases/pay001-release-manifest.json").read_bytes()
    require(sha(raw) == MANIFEST_SHA, "Unreviewed release manifest")
    manifest = json.loads(raw)
    require(manifest["project_ref"] == "yzsoczlghgcqitevamfo"
            and manifest["direct_db_host"] == "db.yzsoczlghgcqitevamfo.supabase.co"
            and manifest["database"] == "postgres", "Unexpected production target identity")
    history = manifest["historical"]
    require(len(history) == 16 and len({row["version"] for row in history}) == 16
            and all(re.fullmatch(r"[0-9]{12,14}", row["version"])
                    and SAFE_NAME.fullmatch(row["name"]) for row in history),
            "Unexpected historical mapping")
    return manifest


def exact_bundle(manifest, root=ROOT):
    sys.path.insert(0, str(root / "supabase/tests"))
    from pay001_atomic_bundle import exact_bundle as assemble
    files = [root / "supabase/migrations" / name for name, _ in manifest["sources"]]
    require(len(files) == 6 and all(sha(p.read_bytes()) == digest
            for p, (_, digest) in zip(files, manifest["sources"])),
            "Unreviewed bundle source bytes")
    result = assemble(files).encode()
    require(sha(result) == manifest["bundle_sha256"], "Unreviewed bundle bytes")
    return result


def descriptor(manifest, version, fixture=False):
    require(VERSION.fullmatch(version) is not None, "Explicit 14-digit release version required")
    try:
        version_date = dt.datetime.strptime(version, "%Y%m%d%H%M%S").replace(tzinfo=dt.timezone.utc)
    except ValueError as exc:
        raise Blocked("Invalid release timestamp") from exc
    require(version > max(row["version"] for row in manifest["historical"])
            and version > max(name.split("_", 1)[0] for name, _ in manifest["sources"]),
            "Release version must be later than history and all six sources")
    require((fixture and version == FIXTURE_VERSION) or
            (not fixture and version != FIXTURE_VERSION
             and version_date <= dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=1)),
            "Fixture version forbidden for production; explicit reviewed current release timestamp required")
    return {
        "mode": "fixture-only" if fixture else "production-review-only",
        "project_ref": manifest["project_ref"],
        "direct_db_host": manifest["direct_db_host"],
        "database": manifest["database"],
        "require_tls": "verify-full",
        "manifest_sha256": MANIFEST_SHA,
        "bundle_sha256": manifest["bundle_sha256"],
        "bundle_statement_sha256": BUNDLE_STATEMENT_SHA,
        "version": version,
        "name": BUNDLE_NAME,
        "cli_version": CLI_VERSION,
    }


def verify_descriptor(manifest, record, approved_sha, fixture=False):
    require(re.fullmatch(r"[0-9a-f]{64}", approved_sha) is not None
            and sha(canonical(record)) == approved_sha, "Unapproved or changed release descriptor")
    require(record == descriptor(manifest, record.get("version", ""), fixture), "Unexpected release descriptor")
    return record


def release_files(manifest, record, bundle, successor=None):
    files = {f'{row["version"]}_{row["name"]}.sql': STUB.encode() for row in manifest["historical"]}
    files[f'{record["version"]}_{BUNDLE_NAME}.sql'] = bundle
    if successor is not None:
        # Only a synthetic, pinned test successor is supported by this first
        # release. Real successors require a new reviewed manifest mapping.
        require(record["mode"] == "fixture-only" and successor == ("20990101000001", "pay001_rehearsal_successor", b"SELECT 1;\n"),
                "Unapproved successor")
        v, name, body = successor
        require(v > record["version"], "Successor version collision")
        files[f"{v}_{name}.sql"] = body
    require(len(files) == 17 + bool(successor), "Release mapping collision")
    return files


def generate_workdir(directory, files, root=ROOT):
    require(not directory.exists(), "Release workdir must be fresh")
    migration_dir = directory / "supabase/migrations"
    migration_dir.mkdir(parents=True, mode=0o700)
    # No linked project metadata, secrets, seed files or Vault configuration.
    (directory / "supabase/config.toml").write_text('project_id = "pay001-release-review"\n[db]\nmajor_version = 17\n')
    for name, body in files.items():
        require(re.fullmatch(r"[0-9]{12,14}_[a-z0-9_]+\.sql", name), "Unsafe generated filename")
        (migration_dir / name).write_bytes(body)
    verify_workdir(directory, files)


def verify_workdir(directory, files):
    # The pinned CLI update notifier is explicitly OFF in every invocation.
    # No release-check cache (even valid or empty), linked metadata or symlink
    # is expected or accepted. Never read or interpret an unexpected cache.
    supabase = directory / "supabase"
    require(not directory.is_symlink() and directory.is_dir()
            and not supabase.is_symlink() and supabase.is_dir()
            and {p.name for p in directory.iterdir()} == {"supabase"}
            and {p.name for p in supabase.iterdir()} == {"config.toml", "migrations"},
            "Unreviewed config, CLI cache or linked project metadata")
    m = supabase / "migrations"
    require(not m.is_symlink() and m.is_dir() and {p.name for p in m.iterdir()} == set(files)
            and all(not p.is_symlink() and p.is_file() and p.read_bytes() == files[p.name] for p in m.iterdir()),
            "Release directory drift or mixed original sources")
    config = supabase / "config.toml"
    require(not config.is_symlink() and config.is_file() and config.read_text() ==
            'project_id = "pay001-release-review"\n[db]\nmajor_version = 17\n',
            "Unreviewed config or linked project metadata")


def isolated_cli_env(home):
    # The exact pinned CLI v3.8.0 honors this documented opt-out before
    # fetching or writing .temp/cli-latest. Keep output and workdir strict.
    return {"HOME": str(home), "PATH": "/usr/local/bin:/usr/bin:/bin",
            "SUPABASE_TELEMETRY_DISABLED": "1", "SUPABASE_NO_UPDATE_NOTIFIER": "1"}


CATALOG_SQL = """
SELECT jsonb_build_object(
'columns',(SELECT jsonb_agg(jsonb_build_array(c.relname,a.attname,pg_catalog.format_type(a.atttypid,a.atttypmod),a.attnotnull,c.relrowsecurity) ORDER BY c.relname,a.attname)
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
 WHERE n.nspname='public' AND c.relname IN ('profiles','projects','project_leads','project_messages','project_manual_replies')),
'constraints',(SELECT jsonb_agg(jsonb_build_array(c.relname,con.contype,pg_get_constraintdef(con.oid,true)) ORDER BY c.relname,con.contype,pg_get_constraintdef(con.oid,true))
 FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relname IN ('profiles','projects','project_leads','project_messages','project_manual_replies') AND con.contype IN ('p','f','u')),
'privileges',(SELECT jsonb_agg(jsonb_build_array(c.relname,r.rolname,ARRAY(SELECT p FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p WHERE has_table_privilege(r.oid,c.oid,p))) ORDER BY c.relname,r.rolname)
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN pg_roles r
 WHERE n.nspname='public' AND c.relname IN ('profiles','projects','project_leads','project_messages','project_manual_replies') AND r.rolname IN ('anon','authenticated','service_role')),
'column_leak',EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relname IN ('profiles','projects','project_leads','project_messages','project_manual_replies')
 AND (has_any_column_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,REFERENCES') OR
      has_any_column_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))));
"""


def catalog(sql):
    # The caller runs this through a read-only transaction with fixed search
    # path. No application row, name/email, role identity or secret is selected.
    return json.loads(sql(CATALOG_SQL))


def verify_catalog(manifest, snapshot):
    require(snapshot == {**manifest["prerequisites"], "column_leak": False},
            "Prerequisite catalog/ACL differs from observed reviewed shape")


def ledger(sql, record):
    v = record["version"]
    require(VERSION.fullmatch(v) is not None, "Invalid release version")
    return json.loads(sql("SELECT coalesce(jsonb_agg(jsonb_build_object('version',version,'name',name,"
        f"'statement_sha',CASE WHEN version='{v}' THEN encode(sha256(convert_to(array_to_json(statements)::text,'UTF8')),'hex') ELSE NULL END) ORDER BY version),'[]'::jsonb) "
        "FROM supabase_migrations.schema_migrations;"))


def ledger_phase(manifest, record, rows):
    historical = sorted([dict(row, statement_sha=None) for row in manifest["historical"]], key=lambda row: row["version"])
    applied = dict(version=record["version"], name=BUNDLE_NAME, statement_sha=BUNDLE_STATEMENT_SHA)
    if rows == historical:
        return "before"
    if rows == historical + [applied]:
        return "after"
    raise Blocked("Exact historical/bundle ledger mismatch; no repair or replay")


def quote_state(sql, phase):
    names = ",".join("'" + s + "'" for s in PUBLIC_FUNCTIONS)
    state = json.loads(sql("SELECT jsonb_build_object('schema',to_regnamespace('eventnexus_billing_private') IS NOT NULL,"
        "'public_names',coalesce((SELECT jsonb_agg(p.proname ORDER BY p.proname) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace "
        f"WHERE n.nspname='public' AND p.proname IN ({names})),'[]'::jsonb));"))
    if phase == "before":
        require(state == {"schema": False, "public_names": []}, "Unexpected partial or earlier billing schema")
        return state
    require(state == {"schema": True, "public_names": sorted(PUBLIC_FUNCTIONS)}, "Missing or ambiguous billing RPCs")
    state["tables"] = json.loads(sql("SELECT coalesce(jsonb_agg(c.relname ORDER BY c.relname),'[]'::jsonb) "
        "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='eventnexus_billing_private' AND c.relkind IN ('r','p','v','m','f');"))
    require(state["tables"] == sorted(PRIVATE_TABLES), "Unexpected billing table set")
    checks = [
        f"(SELECT count(*)=1 AND bool_and(singleton AND NOT enabled) FROM eventnexus_billing_private.{t})" for t in GATES
    ] + [
        "(SELECT count(*)=1 AND bool_and(singleton AND NOT enabled AND actor_id IS NULL) FROM eventnexus_billing_private.quote_owner_authority)"
    ] + [f"NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.{t})" for t in EMPTY] + [
        "NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='eventnexus_billing_private' AND c.relkind='r' AND "
        "(NOT c.relrowsecurity OR has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR "
        "has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR "
        "has_table_privilege('service_role',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR "
        "has_any_column_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,REFERENCES') OR "
        "has_any_column_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,REFERENCES') OR "
        "has_any_column_privilege('service_role',c.oid,'INSERT,UPDATE,REFERENCES') OR (c.relname<>'project_quote_drafts' AND has_any_column_privilege('service_role',c.oid,'SELECT'))))",
        "has_table_privilege('service_role','eventnexus_billing_private.project_quote_drafts','SELECT')",
        "NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE "
        f"(n.nspname='public' AND p.proname IN ({names}) OR n.nspname='eventnexus_billing_private') AND "
        "(has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE')))",
        "NOT has_function_privilege('service_role','public.record_project_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)','EXECUTE')",
        "NOT has_function_privilege('service_role','eventnexus_billing_private.record_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)','EXECUTE')",
    ]
    require(sql("SELECT " + " AND ".join(checks) + ";") == "t", "Billing gates/data/ACL not in pre-activation state")
    functions = json.loads(sql("SELECT jsonb_agg(jsonb_build_array(n.nspname,p.proname,oidvectortypes(p.proargtypes),"
        "p.prosecdef,has_function_privilege('service_role',p.oid,'EXECUTE'),"
        "encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')) ORDER BY n.nspname,p.proname,oidvectortypes(p.proargtypes)) "
        "FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eventnexus_billing_private' "
        f"OR (n.nspname='public' AND p.proname IN ({names}));"))
    require(sha(canonical(functions)) == POST_FUNCTION_SHA, "Billing function body/signature/service ACL drift")
    state["function_sha"] = POST_FUNCTION_SHA
    state["safe"] = True
    return state


def parse_plan(stdout, stderr, expected, target):
    lines = [line.strip() for line in (stdout + "\n" + stderr).splitlines() if line.strip()]
    require(lines.count(f"Target: custom Postgres ({target})") == 1
            and lines.count("DRY RUN: migrations will *not* be pushed to the database.") == 1,
            "Unverified CLI dry-run target or mode")
    # Pinned CLI 3.8.0 output contract. No generic warning swallowing.
    allowed = {f"Target: custom Postgres ({target})",
               "DRY RUN: migrations will *not* be pushed to the database."}
    if not expected:
        allowed.add("Remote database is up to date.")
        require(lines.count("Remote database is up to date.") == 1, "Missing no-change confirmation")
    else:
        allowed.update({"Would push these migrations:", "Finished supabase db push."})
        require(lines.count("Would push these migrations:") == 1
                and lines.count("Finished supabase db push.") == 1, "Missing planned migration report")
    planned = [line[2:] for line in lines if line.startswith("• ")]
    require(planned == expected and all(line in allowed or line.startswith("• ") for line in lines)
            and all(lines.count(line) == 1 for line in allowed), "Unexpected/malformed dry-run plan")
    return planned


def fixture_url(database, port):
    require(FIXTURE_DB.fullmatch(database) is not None and port in (54330, 54331), "Only runner-owned loopback fixture target")
    return f"postgresql://postgres:postgres@127.0.0.1:{port}/{database}?sslmode=disable"


def local_plan(*, manifest, record, approved_sha, bundle, sql, database, oid, port, cli, successor=None):
    """Call only after an independent physical runner-owned endpoint proof.

    No remote target parameter or apply path. The guarded native integration
    provides the same fixed loopback endpoint and database identity callbacks.
    """
    verify_descriptor(manifest, record, approved_sha, fixture=True)
    require(sha(bundle) == manifest["bundle_sha256"], "Bundle changed")
    url = fixture_url(database, port)
    def snapshot():
        identity = json.loads(sql("SELECT jsonb_build_object('database',current_database(),"
                       "'oid',(SELECT oid::bigint FROM pg_database WHERE datname=current_database()),'user',current_user);"))
        require(identity == {"database": database, "oid": oid, "user": "postgres"}, "Fixture database identity mismatch")
        verify_catalog(manifest, catalog(sql))
        rows = ledger(sql, record)
        phase = ledger_phase(manifest, record, rows)
        return phase, rows, quote_state(sql, phase)
    before = snapshot()
    require(successor is None or before[0] == "after", "Successor requires exactly applied bundle")
    expected = ([f'{record["version"]}_{BUNDLE_NAME}.sql'] if before[0] == "before"
                else [f"{successor[0]}_{successor[1]}.sql"] if successor else [])
    files = release_files(manifest, record, bundle, successor)
    with tempfile.TemporaryDirectory(prefix="pay001-release-proof-") as tmp:
        tmp = Path(tmp)
        home = tmp / "home"
        home.mkdir()
        work = tmp / "work"
        generate_workdir(work, files)
        env = isolated_cli_env(home)
        version = subprocess.run([cli, "--version"], cwd=work, env=env, text=True, capture_output=True, timeout=15)
        require(version.returncode == 0 and version.stdout.strip() == CLI_VERSION and not version.stderr.strip(), "Unreviewed Supabase CLI")
        verify_workdir(work, files)
        plan = subprocess.run([cli, "db", "push", "--skip-vault", "--dry-run", "--workdir", str(work), "--remote=" + url],
                              cwd=work, env=env, capture_output=True, text=True, timeout=45)
        require(plan.returncode == 0, "CLI dry-run refused; do not repair or use include-all")
        verify_workdir(work, files)
        result = parse_plan(plan.stdout, plan.stderr, expected, f"127.0.0.1:{port}")
    require(snapshot() == before, "Target ledger/schema changed during planner")
    return result


def main():
    parser = argparse.ArgumentParser(description="Review-only release descriptor; no production connection or mutation")
    parser.add_argument("action", choices=["describe"])
    parser.add_argument("--version", required=True, help="Explicit proposed release identity (not authorization)")
    args = parser.parse_args()
    manifest = load_manifest()
    exact_bundle(manifest)
    record = descriptor(manifest, args.version)
    print(json.dumps({"descriptor": record, "descriptor_sha256": sha(canonical(record)),
        "state": "REVIEW_ONLY_TARGET_NOT_CONNECTED_OR_VERIFIED",
        "deployment_authorized": False}, indent=2))


if __name__ == "__main__":
    try:
        main()
    except Blocked as exc:
        raise SystemExit(f"BLOCKED: {exc}") from exc
