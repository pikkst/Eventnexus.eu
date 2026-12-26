"""Pure simulated Docker metadata/challenge tests; no daemon or DB access."""
import copy
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from pay001_local_postgres_endpoint import (
    CONTAINER_NAME, DOCKER_HOST, NETWORK_NAME, PROJECT_ID,
    challenge_sql, is_direct_native, prove_endpoint, validate_docker_mapping,
)


class LocalEndpointTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        (self.root / "supabase").mkdir()
        (self.root / "supabase/config.toml").write_text(
            f'project_id = "{PROJECT_ID}"\n[db]\nport = 54330\nmajor_version = 17\n', encoding="utf-8")
        self.nat = {"address": "172.19.0.4", "port": 5432, "database": "postgres",
                    "user": "postgres", "session_user": "postgres", "version_num": 170012}
        self.info = {"id": "a" * 64, "name": "/" + CONTAINER_NAME, "running": True,
                     "image": "public.ecr.aws/supabase/postgres:17.12.0.012", "project": PROJECT_ID,
                     "workdir": str(self.root), "ports": {"5432/tcp": [
                         {"HostIp": "0.0.0.0", "HostPort": "54330"},
                         {"HostIp": "::", "HostPort": "54330"}]},
                     "networks": {NETWORK_NAME: {"IPAddress": "172.19.0.4"}}}
        self.app = "pay001-purge-" + "b" * 32

    def prove(self, allow=True):
        return prove_endpoint(self.nat, 123, self.app, self.root, allow)

    def test_native_loopback_never_uses_docker(self):
        native = {**self.nat, "address": "127.0.0.1", "port": 54330}
        with patch("pay001_local_postgres_endpoint.subprocess.run") as run:
            self.assertEqual(prove_endpoint(native, 123, self.app, self.root, False), "native-loopback")
            run.assert_not_called()
        self.assertFalse(is_direct_native(self.nat))
        self.assertFalse(is_direct_native({**native, "port": 5432}))

    def test_wrong_sql_identity_denied(self):
        for update in ({"user": "service_role"}, {"session_user": "other"}, {"database": "production"},
                       {"version_num": 180000}, {"port": "5432"}, {"version_num": True}):
            with self.subTest(update=update), self.assertRaises(RuntimeError):
                is_direct_native({**self.nat, **update})

    def test_docker_nat_requires_explicit_opt_in(self):
        with patch("pay001_local_postgres_endpoint.subprocess.run") as run:
            with self.assertRaises(RuntimeError):
                self.prove(False)
            run.assert_not_called()

    def test_exact_published_docker_mapping(self):
        self.assertEqual(validate_docker_mapping(self.nat, self.info, self.root), "a" * 64)
        loopback = copy.deepcopy(self.info)
        loopback["ports"]["5432/tcp"] = [{"HostIp": "127.0.0.1", "HostPort": "54330"}]
        self.assertEqual(validate_docker_mapping(self.nat, loopback, self.root), "a" * 64)

    def test_official_ghcr_fallback_is_the_same_local_container_proof(self):
        image = "ghcr.io/supabase/postgres:17.12.0.012"
        info = {**self.info, "image": image}
        self.assertEqual(validate_docker_mapping(self.nat, info, self.root), "a" * 64)
        with patch("pay001_local_postgres_endpoint.subprocess.run") as run:
            run.side_effect = [subprocess.CompletedProcess([], 0, json.dumps(info), ""),
                               subprocess.CompletedProcess([], 0, "t\n", "")]
            self.assertEqual(self.prove(), "verified-local-supabase-nat")
            self.assertEqual(run.call_count, 2)
            self.assertEqual(run.call_args.args[0][-1], challenge_sql(123, self.app))

    def test_image_registry_and_tag_are_strict_before_any_container_exec(self):
        # The CLI may try unqualified Docker Hub as a further fallback, but
        # this disposable proof only trusts the two reviewed mirror names.
        unexpected = (
            "ghcr.io.evil.example/supabase/postgres:17.12.0.012",
            "public.ecr.aws.evil.example/supabase/postgres:17.12.0.012",
            "registry.example/ghcr.io/supabase/postgres:17.12.0.012",
            "ghcr.io/other/postgres:17.12.0.012",
            "ghcr.io/supabase/cli/postgres:17.12.0.012",
            "ghcr.io/supabase/postgres-extra:17.12.0.012",
            "ghcr.io/supabase/postgres:18.12.0.012",
            "ghcr.io/supabase/postgres:16.12.0.012",
            "ghcr.io/supabase/postgres:latest",
            "ghcr.io/supabase/postgres:17.12",
            "ghcr.io/supabase/postgres:17.12.0.012.1",
            "ghcr.io/supabase/postgres:17.12.0.012-orioledb",
            "ghcr.io/supabase/postgres:17.12.0.012@sha256:" + "a" * 64,
            "ghcr.io/supabase/postgres@sha256:" + "a" * 64,
            "sha256:" + "a" * 64,
            "docker.io/supabase/postgres:17.12.0.012",
            "supabase/postgres:17.12.0.012",
            "ghcr.io/supabase/postgres:17.１２.0.012",
            "ghcr.io/supabase/postgres:17.12.0.012\n",
            None,
        )
        for image in unexpected:
            with self.subTest(image=image), patch("pay001_local_postgres_endpoint.subprocess.run") as run:
                run.return_value = subprocess.CompletedProcess([], 0, json.dumps({**self.info, "image": image}), "")
                with self.assertRaisesRegex(RuntimeError, "unexpected local PostgreSQL image"):
                    self.prove()
                self.assertEqual(run.call_count, 1)

    def test_wrong_container_metadata_denied(self):
        for changes in ({"name": "/other-db"}, {"project": "other"}, {"workdir": "/unrelated"},
                        {"id": "abc"}, {"running": False}, {"image": "other/postgres:17.12.0.012"},
                        {"image": "public.ecr.aws/supabase/postgres:18.1.0"}, {"project": None}):
            with self.subTest(changes=changes), self.assertRaises(RuntimeError):
                validate_docker_mapping(self.nat, {**self.info, **changes}, self.root)

    def test_wrong_or_ambiguous_network_denied(self):
        for networks in ({"other": {"IPAddress": "172.19.0.4"}},
                         {NETWORK_NAME: {"IPAddress": "172.19.0.4"}, "bridge": {"IPAddress": "172.17.0.2"}},
                         {NETWORK_NAME: {"IPAddress": "172.19.0.5"}},
                         {NETWORK_NAME: {"IPAddress": None}}, {NETWORK_NAME: {"IPAddress": 2886926340}},
                         {NETWORK_NAME: {"IPAddress": "8.8.8.8"}}):
            with self.subTest(networks=networks), self.assertRaises(RuntimeError):
                validate_docker_mapping(self.nat, {**self.info, "networks": networks}, self.root)
        for endpoint in ({**self.nat, "address": "10.1.2.3"}, {**self.nat, "address": "8.8.8.8"},
                         {**self.nat, "port": 54330}, {**self.nat, "address": "127.0.0.1"}):
            with self.subTest(endpoint=endpoint), self.assertRaises(RuntimeError):
                validate_docker_mapping(endpoint, self.info, self.root)

    def test_wrong_or_ambiguous_port_denied(self):
        bad = [None, [], [{"HostIp": "0.0.0.0", "HostPort": "54331"}],
               [{"HostIp": "192.168.1.1", "HostPort": "54330"}],
               [{"HostIp": "::", "HostPort": "54330"}],
               [{"HostIp": "127.0.0.1", "HostPort": "54330"}, {"HostIp": "0.0.0.0", "HostPort": "54330"}]]
        for bindings in bad:
            with self.subTest(bindings=bindings), self.assertRaises(RuntimeError):
                validate_docker_mapping(self.nat, {**self.info, "ports": {"5432/tcp": bindings}}, self.root)
        extra = copy.deepcopy(self.info)
        extra["ports"]["9999/tcp"] = [{"HostIp": "0.0.0.0", "HostPort": "54330"}]
        with self.assertRaises(RuntimeError):
            validate_docker_mapping(self.nat, extra, self.root)

    def test_docker_command_and_challenge_are_local_and_sanitized(self):
        with patch.dict("os.environ", {"DOCKER_HOST": "tcp://remote.example:2375", "DOCKER_CONTEXT": "other", "PGPASSWORD": "ambient"}), \
             patch("pay001_local_postgres_endpoint.subprocess.run") as run:
            run.side_effect = [subprocess.CompletedProcess([], 0, json.dumps(self.info), ""),
                               subprocess.CompletedProcess([], 0, "t\n", "")]
            self.assertEqual(self.prove(), "verified-local-supabase-nat")
            self.assertEqual(run.call_count, 2)
            first, second = run.call_args_list
            for call in (first, second):
                args = call.args[0]
                self.assertEqual(args[0], "docker")
                self.assertEqual(args[3:5], ["--host", DOCKER_HOST])
                self.assertEqual(set(call.kwargs["env"]), {"PATH", "HOME"})
            self.assertEqual(first.args[0][-1], CONTAINER_NAME)
            self.assertNotIn(".Config.Env", first.args[0][-2])
            self.assertEqual(second.args[0][5:9], ["exec", "a" * 64, "env", "-i"])
            self.assertIn("127.0.0.1", second.args[0])
            self.assertIn("5432", second.args[0])
            self.assertEqual(second.args[0][-1], challenge_sql(123, self.app))

    def test_missing_or_wrong_challenge_denied(self):
        for answer in ("f\n", "", "t\nf", "true"):
            with self.subTest(answer=answer), patch("pay001_local_postgres_endpoint.subprocess.run") as run:
                run.side_effect = [subprocess.CompletedProcess([], 0, json.dumps(self.info), ""),
                                   subprocess.CompletedProcess([], 0, answer, "")]
                with self.assertRaises(RuntimeError):
                    self.prove()

    def test_invalid_inspection_does_not_exec(self):
        with patch("pay001_local_postgres_endpoint.subprocess.run") as run:
            run.return_value = subprocess.CompletedProcess([], 0, json.dumps({**self.info, "project": "wrong"}), "")
            with self.assertRaises(RuntimeError):
                self.prove()
            self.assertEqual(run.call_count, 1)

    def test_docker_unavailable_or_malformed_denied(self):
        for effect in (FileNotFoundError("docker absent"), subprocess.TimeoutExpired("docker", 10),
                       subprocess.CalledProcessError(1, "docker", stderr="private diagnostic")):
            with self.subTest(effect=type(effect).__name__), patch("pay001_local_postgres_endpoint.subprocess.run", side_effect=effect):
                with self.assertRaisesRegex(RuntimeError, "local Docker inspection or challenge failed"):
                    self.prove()
        with patch("pay001_local_postgres_endpoint.subprocess.run", return_value=subprocess.CompletedProcess([], 0, "not-json", "")):
            with self.assertRaises(RuntimeError):
                self.prove()

    def test_config_changed_denies_without_docker(self):
        (self.root / "supabase/config.toml").write_text('project_id = "other"\n[db]\nport = 54330\nmajor_version = 17\n', encoding="utf-8")
        with patch("pay001_local_postgres_endpoint.subprocess.run") as run:
            with self.assertRaises(RuntimeError):
                self.prove()
            run.assert_not_called()

    def test_wrong_challenge_fields_denied(self):
        for pid, app in ((0, self.app), ("123", self.app), (True, self.app), (123, "other"), (123, "pay001-purge-' OR 1=1")):
            with self.subTest(pid=pid, app=app), self.assertRaises(RuntimeError):
                challenge_sql(pid, app)


if __name__ == "__main__":
    unittest.main()
