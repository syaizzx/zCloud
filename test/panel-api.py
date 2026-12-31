"""Smoke test against the loopback-only temporary installer stack."""
import http.cookiejar
import json
import secrets
import sys
import urllib.error
import urllib.request

origin = f"http://127.0.0.1:{int(sys.argv[1])}"
client = urllib.request.build_opener(urllib.request.ProxyHandler({}),
                                     urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))


def request(path, data=None, expected=200):
    body = None if data is None else json.dumps(data).encode()
    req = urllib.request.Request(origin + path, data=body, headers={"Content-Type": "application/json", "Origin": origin})
    try:
        response = client.open(req, timeout=10)
    except urllib.error.HTTPError as exc:
        response = exc
    with response:
        if response.status != expected:
            raise RuntimeError(f"{path} returned {response.status}, expected {expected}")
        return json.load(response)


with client.open(origin + "/", timeout=10) as landing:
    content = landing.read()
    assert b"Hosting WhatsApp, trial dan pembelian belum aktif" in content and b"/daftar?paket=" not in content

password = sys.stdin.read().strip() or secrets.token_hex(24) + "Qa!"
account = {"email": "panel-qa@example.test", "password": password}
if sys.argv[2] == "new":
    request("/api/auth/register", dict(account, name="Panel QA", plan="play"), 202)
request("/api/auth/login", account)
availability = request("/api/billing/availability")
assert availability["runtimeReady"] is False
assert availability["available"]["play"] is False and availability["available"]["starter"] is False
for plan in ("play", "starter"):
    request("/api/billing/orders", {"plan": plan}, 503)
overview = request("/api/billing/overview")
assert overview["panelOnly"] is True
assert overview["user"]["trialClaim"] is None
assert not overview["invoices"] and not overview["subscriptions"] and not overview["checkoutEnabled"]
