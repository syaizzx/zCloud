"""Compare synthetic VM fixtures across installer runs. Never print identities or secrets."""
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys

root = Path.cwd()


def require(ok, what):
    if not ok:
        raise SystemExit(f"FAIL installer fixture: {what}")


def run(*args):
    result = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=120)
    require(result.returncode == 0, args[0])
    return result.stdout.strip()


def digest(item):
    return hashlib.sha256(item).hexdigest()


def postgres(sql):
    return run("docker", "compose", "exec", "-T", "postgres", "psql",
               "-X", "-U", "zcloud", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql)


def verify():
    require(os.geteuid() == 0 and Path("/run/i2-guest").is_file(), "disposable VM required")
    require(sys.argv[1:] in (["capture"], ["compare"]), "use capture or compare")
    require(root.parent == Path("/opt/i2") and (root / ".zcloud-install").is_file(), "QA deployment")
    env = dict(line.split("=", 1) for line in Path(".env").read_text().splitlines() if "=" in line)
    for filename in (".env", "admin.credentials"):
        require(Path(filename).stat().st_mode & 0o077 == 0, "private files")
    require(postgres("SELECT count(*) FROM users WHERE role='ADMIN'") == b"1", "one admin")
    require(postgres("SELECT count(*) FROM users WHERE id='i2buyer'") == b"1", "customer")
    require(postgres("SELECT string_agg(slug, ',' ORDER BY slug) FROM plans") == b"high,medium,play,starter", "plans")
    migrations = sorted(f.parent.name for f in Path("packages/database/prisma/migrations").glob("*/migration.sql"))
    applied = postgres("SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL "
                       "AND rolled_back_at IS NULL ORDER BY migration_name").decode().splitlines()
    require(migrations and sorted(applied) == migrations, "migrations")
    state = Path(env["ZCLOUD_STATE_DIR"]) / "node.sqlite"
    with sqlite3.connect(state.as_uri() + "?mode=ro", uri=True) as db:
        require(db.execute("PRAGMA integrity_check").fetchone() == ("ok",), "SQLite")
        node, = db.execute("SELECT scope, engine_id, cpu_milli, memory_mib FROM node")
        instance, = db.execute("SELECT id, identity, storage_project, storage_mib, desired FROM instances")
        key, = db.execute("SELECT secret FROM session_keys WHERE instance_id='i2fixture'")
    require(instance[0] == "i2fixture" and instance[2] > 0 and instance[3:] == (16, "running"), "instance")
    require(re.fullmatch("[0-9a-f]{32}", node[0]), "scope")
    bot = f"zc-{node[0]}-i2fixture"
    pool = Path(env["ZCLOUD_XFS_STORAGE_DIR"])
    mount = run("findmnt", "-nro", "FSTYPE,OPTIONS", "-M", str(pool)).decode()
    require(mount.startswith("xfs ") and re.search(r"\b(pquota|prjquota)\b", mount), "XFS")
    volume = pool / (bot + "-session")
    require(run("docker", "ps", "-a", "--filter", "label=io.zcloud.node=" + node[0],
                "--format", "{{.Names}}") == bot.encode(), "exactly one bot")
    require(run("docker", "inspect", "-f", "{{.State.Health.Status}}", bot) == b"healthy", "bot health")
    # A reconnect can reseal the same credentials with a fresh nonce.
    require((volume / "whatsapp-session.enc").stat().st_size > 29, "encrypted file")
    session = run("docker", "exec", bot, "node", "--input-type=module", "-e", """
        import { authSession } from './auth.mjs';
        import { createHash } from 'node:crypto';
        const creds = authSession(true).state.creds;
        if (!creds.registered || creds.recoveryTest !== 'synthetic-only') process.exit(1);
        console.log(createHash('sha256').update(JSON.stringify(creds)).digest('hex'));
    """)
    data = {
        "database credentials": env["POSTGRES_PASSWORD"],
        "encryption key": env["ZCLOUD_AUTH_ENCRYPTION_KEY"],
        "operator credentials": digest(Path("admin.credentials").read_bytes()),
        "users": digest(postgres('SELECT id,email,"passwordHash",role,status FROM users ORDER BY id')),
        "node": node, "instance": instance, "session key": key,
        "pool": [str(pool), (pool.parent / "pool.xfs").stat().st_ino, env["ZCLOUD_STORAGE_BUDGET_MIB"]],
        "volume": volume.stat().st_ino,
        "config": digest((volume / "bot/config.json").read_bytes()),
        "SQLite bot": digest((volume / "bot/state.sqlite").read_bytes()),
        "encrypted session": digest(session),
    }
    proof = {k: digest(json.dumps(v).encode()) for k, v in data.items()}
    baseline = root.parent / (root.name + ".proof")
    if sys.argv[1] == "capture":
        os.umask(0o077)
        with baseline.open("x") as out:
            json.dump(proof, out)
    else:
        expected = json.loads(baseline.read_text())
        for field, value in proof.items():
            require(expected.get(field) == value, field)
    print("PASS installer", sys.argv[1], "accounts, migrations, node, storage, secrets, session and bot files")


if __name__ == "__main__":
    verify()
