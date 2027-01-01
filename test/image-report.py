"""Summarize Trivy results without uploading Docker archives or raw reports."""
import json
import os
import sys

label, path = sys.argv[1:]
with open(path, encoding="utf-8") as report:
    data = json.load(report)
if not data.get("Results") or not data["Metadata"].get("OS"):
    sys.exit(f"Missing OS scan for {label}")

findings = set()
for result in data["Results"]:
    # Only the upstream binary is versioned by Caddy. Its OS packages are ours.
    upstream = (label == "caddy" and result.get("Type") == "gobinary"
                and result.get("Target") == "usr/bin/caddy")
    for item in result.get("Vulnerabilities", []):
        findings.add((item["Severity"], item["VulnerabilityID"], item["PkgName"],
                      item["InstalledVersion"], item.get("FixedVersion", ""), upstream))
blocked = 0
for severity, advisory, package, version, fix, upstream in sorted(findings):
    print(label, severity, advisory, package, version, "→", fix or "unfixed")
    if severity == "CRITICAL" or (not upstream and severity == "HIGH" and fix):
        blocked += 1
summary = f"- **{label}** — {len(findings)} High/Critical, {blocked} blocking"
print(summary)
if findings and os.getenv("GITHUB_ACTIONS"):
    print(f"::warning::{label} has {len(findings)} High/Critical findings. Review before release.")
if os.getenv("GITHUB_STEP_SUMMARY"):
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as output:
        print(summary, file=output)
sys.exit(int(blocked > 0))
