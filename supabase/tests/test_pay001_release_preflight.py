"""Pure release manifest and response-parser adversarial tests."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/releases"))
import pay001_release as r


class ReleasePreflightTest(unittest.TestCase):
    def setUp(self):
        self.m = r.load_manifest()
        self.bundle = r.exact_bundle(self.m)
        self.record = r.descriptor(self.m, r.FIXTURE_VERSION, fixture=True)
        self.approved = r.sha(r.canonical(self.record))

    def test_descriptor_requires_explicit_exact_identity(self):
        self.assertEqual(r.verify_descriptor(self.m,self.record,self.approved,fixture=True), self.record)
        for key, value in (("project_ref","wrong"),("direct_db_host","db.wrong.supabase.co"),
                           ("version","20990101000001"),("require_tls","disable")):
            altered = dict(self.record, **{key:value})
            with self.assertRaises(r.Blocked):
                r.verify_descriptor(self.m, altered, r.sha(r.canonical(altered)), fixture=True)
        with self.assertRaises(r.Blocked):
            r.descriptor(self.m, r.FIXTURE_VERSION)
        for bad in ("202612251200","20261301000000","20261224062708"):
            with self.assertRaises(r.Blocked):
                r.descriptor(self.m,bad,fixture=True)

    def test_version_collision_and_unauthorized_successor(self):
        for x in (("20990101000000","same",b"SELECT 1;\n"),
                  ("20990101000001","pay001_rehearsal_successor",b"SELECT 2;\n")):
            with self.assertRaises(r.Blocked):r.release_files(self.m,self.record,self.bundle,x)

    def test_pinned_manifest_and_bundle_tampering(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp=Path(tmp)
            (tmp/"scripts/releases").mkdir(parents=True)
            shutil.copyfile(r.MANIFEST_PATH,tmp/"scripts/releases/pay001-release-manifest.json")
            (tmp/"supabase/migrations").mkdir(parents=True)
            for name,_ in self.m["sources"]:
                shutil.copyfile(ROOT/"supabase/migrations"/name,tmp/"supabase/migrations"/name)
            self.assertEqual(r.load_manifest(tmp),self.m)
            path=tmp/"supabase/migrations"/self.m["sources"][0][0]
            path.write_bytes(path.read_bytes()+b" ")
            with self.assertRaises(r.Blocked):r.exact_bundle(self.m,tmp)
            path=tmp/"scripts/releases/pay001-release-manifest.json"
            path.write_bytes(path.read_bytes()+b" ")
            with self.assertRaises(r.Blocked):r.load_manifest(tmp)

    def test_workdir_exact_leaf_bytes(self):
        files=r.release_files(self.m,self.record,self.bundle)
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/"work"
            r.generate_workdir(path,files)
            self.assertEqual(len(files),17)
            mixed=path/"supabase/migrations"/self.m["sources"][0][0]
            mixed.write_bytes(b"SELECT 1;")
            with self.assertRaises(r.Blocked):r.verify_workdir(path,files)
            mixed.unlink()
            stub=path/"supabase/migrations"/next(iter(files))
            self.assertIn(b"RAISE EXCEPTION",stub.read_bytes())
            stub.write_bytes(b"SELECT 1;")
            with self.assertRaises(r.Blocked):r.verify_workdir(path,files)

    def test_ledger_requires_complete_exact_order_and_bundle_statement_digest(self):
        history=sorted([dict(x, statement_sha=None) for x in self.m["historical"]],key=lambda x:x["version"])
        self.assertEqual(r.ledger_phase(self.m,self.record,history),"before")
        added=dict(version=r.FIXTURE_VERSION,name=r.BUNDLE_NAME,statement_sha=r.BUNDLE_STATEMENT_SHA)
        self.assertEqual(r.ledger_phase(self.m,self.record,history+[added]),"after")
        for bad in (history[:-1],history+[dict(added,statement_sha="0"*64)],history+[dict(added,name="wrong")],
                    history+[dict(added,version="20990101000002")],history+[added,added]):
            with self.assertRaises(r.Blocked):r.ledger_phase(self.m,self.record,bad)

    def test_strict_cli_output(self):
        target="127.0.0.1:54330"
        prefix=f"Target: custom Postgres ({target})\nDRY RUN: migrations will *not* be pushed to the database.\n"
        filename=f"{r.FIXTURE_VERSION}_{r.BUNDLE_NAME}.sql"
        self.assertEqual(r.parse_plan("",prefix+"Remote database is up to date.\n",[],target),[])
        good=prefix+"Would push these migrations:\n • "+filename+"\n"
        self.assertEqual(r.parse_plan("Finished supabase db push.\n",good,[filename],target),[filename])
        for bad in (good+"• "+filename,good.replace(target,"wrong"),good.replace(filename,"wrong.sql"),
                    good+"warning",good.replace("DRY RUN: migrations will *not* be pushed to the database.",""),
                    good+"Would push these migrations:",prefix+"Remote database is up to date."):
            with self.assertRaises(r.Blocked):r.parse_plan("Finished supabase db push.",bad,[filename],target)

    def test_snapshot_catalog_and_target_guards(self):
        snapshot={**self.m["prerequisites"],"column_leak":False}
        r.verify_catalog(self.m,snapshot)
        for bad in (dict(snapshot,column_leak=True),dict(snapshot,columns=[]),dict(snapshot,privileges=[])):
            with self.assertRaises(r.Blocked):r.verify_catalog(self.m,bad)
        for db,port in (("postgres",54330),("eventnexus_pay001_purge_"+"a"*32,5432),
                        ("postgresql://wrong",54331)):
            with self.assertRaises(r.Blocked):r.fixture_url(db,port)

    def test_public_cli_cannot_apply_or_connect(self):
        cmd=[sys.executable,str(ROOT/"scripts/releases/pay001_release.py")]
        for action in ("apply","plan-production","repair","plan-local"):
            out=subprocess.run(cmd+[action,"--version",r.FIXTURE_VERSION],capture_output=True,text=True)
            self.assertNotEqual(out.returncode,0)
        out=subprocess.run(cmd+["describe","--version",r.FIXTURE_VERSION],capture_output=True,text=True)
        self.assertNotEqual(out.returncode,0)
        # Exact source date is earlier, but no production ID is selected by tool.
        out=subprocess.run(cmd+["describe","--version","20261225170000"],capture_output=True,text=True)
        self.assertEqual(out.returncode,0,out.stderr)
        value=json.loads(out.stdout)
        self.assertFalse(value["deployment_authorized"])
        self.assertEqual(value["state"],"REVIEW_ONLY_TARGET_NOT_CONNECTED_OR_VERIFIED")


if __name__=="__main__":
    unittest.main()
