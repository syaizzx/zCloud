"""Read-only recovery checks plus a synthetic operator login on an isolated QA host."""
import argparse
import base64
import hashlib
import hmac
import http.client
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import time


def check(value, message):
    if not value:
        raise RuntimeError(message)


def run(*argv, data=b""):
    return subprocess.run(argv, input=data, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          timeout=120, check=True).stdout.decode().strip()


def login(account, port):
    email = account["email"]
    check(email == "operator@example.test", "Akun bukan fixture QA")
    def post(**extra):
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=60)
        try:
            conn.request("POST", "/api/auth/login", json.dumps(dict(email=email, password=account["password"], **extra)),
                         {"Content-Type": "application/json", "Origin": f"http://127.0.0.1:{port}"})
            res = conn.getresponse()
            return res.status, json.loads(res.read()), res.getheader("Set-Cookie")
        finally:
            conn.close()
    code, result, _ = post()
    check(code == 401 and result.get("code") == "OTP_REQUIRED", "TOTP tidak diwajibkan")
    secret = base64.b32decode(account["secret"])
    counter = int(time.time()) // 30
    digest = hmac.digest(secret, counter.to_bytes(8, "big"), "sha1")
    offset = digest[-1] & 15
    otp = (int.from_bytes(digest[offset:offset + 4], "big") & 0x7fffffff) % 1000000
    code, result, cookie = post(otp=f"{otp:06d}")
    check(code == 200 and result.get("redirectTo") == "/panel" and cookie, "Login TOTP gagal")
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=60)
    conn.request("GET", "/api/auth/me", headers={"Cookie": cookie.split(";")[0]})
    response = conn.getresponse()
    check(response.status == 200 and json.loads(response.read())["user"]["role"] == "ADMIN", "Sesi admin gagal")
    conn.close()
    print("PASS login, TOTP, session", flush=True)


def verify(source, target, snapshot):
    account = json.loads((source / "account.json").read_text())
    values = dict(line.split("=", 1) for line in (target / ".env").read_text().splitlines() if "=" in line)
    project = values["COMPOSE_PROJECT_NAME"]
    check(project.startswith("zcrestore") and values["POSTGRES_DB"] == "qa" and
          values["ZCLOUD_BIND"] == "127.0.0.1" and values["ZCLOUD_HTTP_PORT"] == "3000" and
          (target / ".zcloud-install").is_file(), "Deployment bukan restore QA lokal aktif")
    db = sqlite3.connect((target / ".engine/node.sqlite").as_uri() + "?mode=ro", uri=True)
    scope, engine = db.execute("SELECT scope,engine_id FROM node").fetchone()
    rows = db.execute("SELECT id,identity FROM instances").fetchall()
    check(len(rows) == 1 and rows[0][1] == hashlib.sha256(b"invoice").hexdigest()[:32], "Identitas instance berubah")
    check(engine == run("docker", "info", "--format", "{{.ID}}"), "Identitas Docker berbeda")
    original = sqlite3.connect((snapshot / "node.sqlite").as_uri() + "?immutable=1", uri=True)
    old_scope, old_engine = original.execute("SELECT scope,engine_id FROM node").fetchone()
    check(old_scope == scope and old_engine != engine, "Scope berubah atau Docker asal masih digunakan")
    for sql in ("SELECT id,identity,plan_id,desired,storage_mib FROM instances ORDER BY id",
                "SELECT instance_id,secret FROM session_keys ORDER BY instance_id"):
        before = original.execute(sql).fetchall()
        check(len(before) == 1 and before == db.execute(sql).fetchall(), "Data instance atau kunci berubah")
    original.close()
    db.close()
    print("PASS scope, rebind, instance, session key", flush=True)
    login(account, int(values["ZCLOUD_HTTP_PORT"]))
    def service(name):
        ids = run("docker", "ps", "-q", "--filter", f"label=com.docker.compose.project={project}",
                  "--filter", f"label=com.docker.compose.service={name}").splitlines()
        check(len(ids) == 1, "Jumlah service tidak sesuai")
        return ids[0]
    query = """SELECT count(*) FROM managed_instances m
      JOIN subscriptions s ON m."subscriptionId"=s.id AND s."userId"=m."ownerId"
      JOIN invoices i ON i."subscriptionId"=s.id AND i."userId"=m."ownerId"
      JOIN orders o ON o.id=i."orderId" AND o."subscriptionId"=s.id AND o."userId"=m."ownerId"
      JOIN users u ON u.id=m."ownerId" AND u.email='buyer@example.test'
      JOIN payments p ON p."invoiceId"=i.id AND p."amountIDR"=i."amountIDR"
      WHERE m."ownerId"='buyer' AND s.status='ACTIVE' AND p.status='SETTLED'
      AND i.status='PAID' AND i."amountIDR"=45000 AND m."engineIdentity"=:'identity'
      AND (SELECT count(*) FROM subscriptions)=1 AND (SELECT count(*) FROM payments)=1
      AND (SELECT count(*) FROM invoices)=1 AND (SELECT count(*) FROM managed_instances)=1;"""
    check(run("docker", "exec", "-i", service("postgres"), "psql", "-U", "qa", "-At",
              "-v", "ON_ERROR_STOP=1", "-v", "identity="+rows[0][1], data=query.encode()) == "1",
          "Transaksi atau kepemilikan tidak sesuai")
    print("PASS owner, invoice, payment, subscription, engine identity", flush=True)
    code = """import {readOAuth} from './dist/lib/integration-settings.js';
      import {readFileSync} from 'node:fs';
      const cfg=await readOAuth('github');
      process.exit(cfg?.clientId==='drill-client' && cfg.clientSecret===readFileSync(0,'utf8') ? 0 : 1);"""
    run("docker", "exec", "-i", "-w", "/app/apps/api", service("api"), "node", "--input-type=module",
        "-e", code, data=account["serviceSecret"].encode())
    print("PASS encrypted integration", flush=True)
    bot = "zc-" + scope + "-" + rows[0][0]
    root = Path(values["ZCLOUD_XFS_STORAGE_DIR"]) / (bot + "-session")
    check((root / "saved").read_text() == "flushed" and json.loads(
        (root / "bot/config.json").read_text()) == {"fixture": "qa"}, "Konfigurasi hilang")
    local = sqlite3.connect((root / "bot/fixture.sqlite").as_uri() + "?mode=ro", uri=True)
    check(local.execute("SELECT value FROM marker").fetchall() == [("before-snapshot",)], "Data bot berubah")
    local.close()
    result = run("docker", "exec", "-i", bot, "node", "control.mjs", "--json", data=b'{"action":"whatsapp-status"}\n')
    check(json.loads(result)["state"] == "connected", "Sesi sintetis gagal dipulihkan")
    print("PASS config, bot SQLite, synthetic encrypted session", flush=True)
    checkpoint, cutoff = (int((source / name).read_text()) for name in ("checkpoint", "cutoff"))
    print(f"snapshot marker age at QA cutoff: {cutoff-checkpoint}s; verification UTC epoch: {int(time.time())}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("fixture", type=Path)
    parser.add_argument("deployment", type=Path)
    parser.add_argument("snapshot", type=Path)
    args = parser.parse_args()
    try:
        verify(args.fixture.resolve(), args.deployment.resolve(), args.snapshot.resolve())
    except RuntimeError as error:
        sys.exit(str(error))
    except Exception as error:
        sys.exit(f"QA verification failed ({type(error).__name__})")
