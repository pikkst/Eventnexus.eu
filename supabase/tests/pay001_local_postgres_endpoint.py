"""Fail-closed endpoint provenance for the disposable PAY-001 CI proof only."""
import ipaddress
import json
from pathlib import Path
import re
import subprocess
import tempfile
import tomllib

PROJECT_ID = "Eventnexus.eu"
HOST_PORT = 54330
CONTAINER_PORT = 5432
PG_MAJOR = 17
CONTAINER_NAME = "supabase_db_" + PROJECT_ID
NETWORK_NAME = "supabase_network_" + PROJECT_ID
DOCKER_HOST = "unix:///var/run/docker.sock"
# Do not request Config.Env, mounts, secrets, or the full inspect document.
INSPECT_FORMAT = (
    '{"id":{{json .Id}},"name":{{json .Name}},"running":{{json .State.Running}},'
    '"image":{{json .Config.Image}},'
    '"project":{{json (index .Config.Labels "com.supabase.cli.project")}},'
    '"workdir":{{json (index .Config.Labels "com.supabase.cli.workdir")}},'
    '"ports":{{json .NetworkSettings.Ports}},"networks":{{json .NetworkSettings.Networks}}}'
)
PRIVATE_V4 = tuple(ipaddress.ip_network(x) for x in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))


def require(condition, reason):
    if not condition:
        raise RuntimeError("Disposable PostgreSQL endpoint rejected: " + reason)


def validate_config(project_root):
    config = tomllib.loads((project_root / "supabase/config.toml").read_text(encoding="utf-8"))
    db = config.get("db", {})
    require(config.get("project_id") == PROJECT_ID and db.get("port") == HOST_PORT
            and db.get("major_version") == PG_MAJOR, "repository local database config changed")


def validate_sql_identity(endpoint):
    require(isinstance(endpoint, dict) and endpoint.get("database") == "postgres"
            and endpoint.get("user") == "postgres" and endpoint.get("session_user") == "postgres"
            and type(endpoint.get("port")) is int
            and type(endpoint.get("version_num")) is int and endpoint["version_num"] // 10000 == PG_MAJOR,
            "unexpected SQL database, role, port or PostgreSQL major")


def is_direct_native(endpoint):
    validate_sql_identity(endpoint)
    return endpoint.get("address") == "127.0.0.1" and endpoint["port"] == HOST_PORT


def validate_docker_mapping(endpoint, info, project_root):
    """Accept only the inspected repository container and its exact IPv4 mapping."""
    validate_sql_identity(endpoint)
    require(isinstance(info, dict), "malformed container inspection")
    require(info.get("name") == "/" + CONTAINER_NAME and info.get("running") is True
            and isinstance(info.get("id"), str) and re.fullmatch(r"[a-f0-9]{64}", info["id"]) is not None,
            "unexpected container ID, name or running state")
    require(info.get("project") == PROJECT_ID and info.get("workdir") == str(project_root.resolve()),
            "container project/workdir label mismatch")
    image = info.get("image")
    # Supabase CLI v3.8.0 docker-registry.ts tries ECR then GHCR with the
    # same image/tag. Keep only the two reviewed mirror paths (no third
    # Docker Hub fallback, arbitrary overrides, digest suffixes or other majors).
    require(isinstance(image, str) and re.fullmatch(r"(?:public\.ecr\.aws|ghcr\.io)/supabase/postgres:17\.[0-9]+(?:\.[0-9]+){1,2}", image) is not None,
            "unexpected local PostgreSQL image")
    ports = info.get("ports")
    require(isinstance(ports, dict), "missing published ports")
    bindings = ports.get("5432/tcp")
    require(isinstance(bindings, list) and 1 <= len(bindings) <= 2, "ambiguous or missing database port binding")
    ipv4 = 0
    ipv6 = 0
    for binding in bindings:
        require(isinstance(binding, dict) and binding.get("HostPort") == str(HOST_PORT), "wrong published database host port")
        if binding.get("HostIp") in ("127.0.0.1", "0.0.0.0"):
            ipv4 += 1
        elif binding.get("HostIp") in ("::1", "::"):
            ipv6 += 1
        else:
            raise RuntimeError("Disposable PostgreSQL endpoint rejected: unexpected host binding")
    require(ipv4 == 1 and ipv6 <= 1, "ambiguous or missing IPv4 loopback-accessible binding")
    for key, items in ports.items():
        if key == "5432/tcp" or items is None:
            continue
        require(isinstance(items, list) and all(isinstance(item, dict) and item.get("HostPort") != str(HOST_PORT) for item in items),
                "another internal port is mapped to the fixture host port")
    networks = info.get("networks")
    require(isinstance(networks, dict) and set(networks) == {NETWORK_NAME}
            and isinstance(networks[NETWORK_NAME], dict), "unexpected or ambiguous container network")
    address = networks[NETWORK_NAME].get("IPAddress")
    require(isinstance(address, str), "invalid container IPv4 type")
    try:
        ip = ipaddress.IPv4Address(address)
    except (ipaddress.AddressValueError, TypeError):
        raise RuntimeError("Disposable PostgreSQL endpoint rejected: invalid container IPv4") from None
    require(any(ip in subnet for subnet in PRIVATE_V4) and str(ip) == endpoint.get("address")
            and endpoint["port"] == CONTAINER_PORT, "SQL address/port does not match exact inspected container")
    return info["id"]


def challenge_sql(pid, application_name):
    require(type(pid) is int and 0 < pid < 2**31 and isinstance(application_name, str)
            and re.fullmatch(r"pay001-purge-[a-f0-9]{32}", application_name) is not None,
            "invalid local session challenge")
    # The host-side persistent psql connection is still open. The in-container
    # query must observe that exact random application_name and backend PID.
    return ("SELECT current_database()='postgres' AND session_user='postgres' AND "
            "EXISTS(SELECT 1 FROM pg_stat_activity WHERE "
            f"pid={pid} AND application_name='{application_name}' AND datname='postgres' AND usename='postgres');")


def prove_endpoint(endpoint, pid, application_name, project_root, allow_docker):
    validate_config(project_root)
    if is_direct_native(endpoint):
        return "native-loopback"
    require(allow_docker is True, "Docker NAT proof not explicitly enabled")
    sql = challenge_sql(pid, application_name)
    # Dedicated empty Docker config; do not inherit DOCKER_HOST/CONTEXT/TLS,
    # PG credentials or any other ambient environment. Explicit local Unix socket.
    with tempfile.TemporaryDirectory(prefix="pay001-local-docker-") as config:
        docker = ["docker", "--config", config, "--host", DOCKER_HOST]
        env = {"PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin", "HOME": config}
        try:
            result = subprocess.run(docker + ["inspect", "--type", "container", "--format", INSPECT_FORMAT, CONTAINER_NAME],
                                    env=env, text=True, capture_output=True, check=True, timeout=10)
            info = json.loads(result.stdout)
            container_id = validate_docker_mapping(endpoint, info, project_root)
            # This is read-only and uses only the known disposable local password;
            # never emit inspect output or subprocess stderr, which may contain data.
            result = subprocess.run(docker + ["exec", container_id, "env", "-i",
                                    "PATH=/usr/local/bin:/usr/bin:/bin:/usr/lib/postgresql/17/bin", "PGPASSWORD=postgres",
                                    "psql", "-X", "-w", "-qAt", "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1", "-p", "5432",
                                    "-U", "postgres", "-d", "postgres", "-c", sql], env=env, text=True,
                                    capture_output=True, check=True, timeout=10)
        except (OSError, subprocess.SubprocessError, json.JSONDecodeError):
            raise RuntimeError("Disposable PostgreSQL endpoint rejected: local Docker inspection or challenge failed") from None
        require(result.stdout.strip() == "t", "host session not observed inside inspected database container")
    return "verified-local-supabase-nat"
