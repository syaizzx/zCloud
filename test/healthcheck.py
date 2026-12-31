"""Run Compose probes in disposable, read-only containers without external networking."""
import json
import os
from pathlib import Path
import secrets
import subprocess
import time


ROOT = Path(__file__).resolve().parents[1]
PROJECT = "zcprobe" + secrets.token_hex(8)
COMPOSE = ["compose", "--env-file", "/dev/null", "-p", PROJECT, "-f", "compose.yml"]
SANDBOX = ["--network", "none", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
           "--tmpfs", "/tmp:rw,nosuid,nodev,size=64m,mode=1777"]
# The first two responses complete. The last accepts the connection but never responds.
SERVER = """
let count = 0;
require('node:http').createServer((req, res) => {
  if (req.url !== (process.argv[1] === '4000' ? '/readyz' : '/healthz')) return res.writeHead(404).end();
  if (++count === 1) return res.writeHead(200).end('ok');
  if (count === 2) return res.writeHead(503).end('unavailable');
}).listen(Number(process.argv[1]), '127.0.0.1', () => console.log('ready'));
"""


def docker(*args, check=True, timeout=60):
    return subprocess.run(["docker", *args], cwd=ROOT, text=True, timeout=timeout, check=check,
                          env={**os.environ, "POSTGRES_PASSWORD": "fixture"}, stdout=subprocess.PIPE)


def check_probe(image, service, port, health):
    kind, *cmd = health["test"]
    if kind != "CMD":
        raise RuntimeError("Expected exec-form probe")
    deadline = int(health["timeout"].removesuffix("s"))
    refused = docker("run", "--rm", *SANDBOX, image, *cmd, check=False)
    if not 0 < refused.returncode < 125:
        raise RuntimeError(f"{service} probe did not reject a closed port")
    container = docker("run", "-d", *SANDBOX, image, "node", "-e", SERVER, str(port)).stdout.strip()
    try:
        for _ in range(30):
            if "ready" in docker("logs", container).stdout:
                break
            time.sleep(0.2)
        else:
            raise RuntimeError("HTTP fixture failed to start")
        for name, expected in (("200", True), ("503", False), ("stalled", False)):
            result = docker("exec", container, *cmd, check=False, timeout=deadline)
            if (result.returncode == 0) != expected or not 0 <= result.returncode < 125:
                raise RuntimeError(f"{service} probe failed for {name}")
        print(f"PASS {service} probe for closed port, HTTP 200, 503 and stalled response")
    finally:
        docker("rm", "-f", container)


def check_web(image, health):
    container = docker("run", "-d", *SANDBOX, image).stdout.strip()
    try:
        for _ in range(30):
            if docker("exec", container, *health["test"][1:], check=False,
                      timeout=int(health["timeout"].removesuffix("s"))).returncode == 0:
                break
            time.sleep(0.5)
        else:
            raise RuntimeError("Next.js did not become healthy")
        def get(path):
            return docker("exec", container, "wget", "-q", "-Y", "off", "-O", "-",
                          "http://127.0.0.1:3000" + path).stdout
        if json.loads(get("/healthz")).get("service") != "zcloud-web" or "zCloud" not in get("/"):
            raise RuntimeError("Unexpected web response")
        print("PASS Next.js health endpoint and landing page")
    finally:
        docker("rm", "-f", container)


if __name__ == "__main__":
    services = json.loads(docker(*COMPOSE, "config", "--format", "json").stdout)["services"]
    images = {name: PROJECT + "-" + name for name in ("api", "web")}
    try:
        docker(*COMPOSE, "build", "api", "web", timeout=600)
        for name, port in (("api", 4000), ("web", 3000)):
            check_probe(images[name], name, port, services[name]["healthcheck"])
        check_web(images["web"], services["web"]["healthcheck"])
    finally:
        docker("image", "rm", *images.values(), check=False)
