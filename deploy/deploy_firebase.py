#!/usr/bin/env python3
"""Deploy a static dist dir (e.g. apps/viewer/dist) to Firebase Hosting via REST, using the gcloud login.
Usage: deploy_firebase.py <project> <site-id> <dist-dir>   (creates the site if missing)"""
import sys, os, gzip, hashlib, json, subprocess, urllib.request, urllib.error

project, site, dist = sys.argv[1:4]
tok = subprocess.check_output([os.path.expanduser("~/google-cloud-sdk/bin/gcloud"), "auth", "print-access-token"], text=True).strip()
BASE = "https://firebasehosting.googleapis.com/v1beta1"

def call(method, url, body=None, raw=None, ctype="application/json"):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(url, data=data, method=method, headers={
        "Authorization": f"Bearer {tok}", "x-goog-user-project": project, "Content-Type": ctype})
    try:
        with urllib.request.urlopen(req) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        sys.exit(f"{method} {url} -> {e.code}: {e.read().decode()[:500]}")

try:
    call("GET", f"{BASE}/projects/{project}/sites/{site}")
except SystemExit:
    call("POST", f"{BASE}/projects/{project}/sites?siteId={site}", {})
files = {}
for root, _, names in os.walk(dist):
    for n in names:
        p = os.path.join(root, n)
        gz = gzip.compress(open(p, "rb").read(), mtime=0)
        files["/" + os.path.relpath(p, dist)] = (hashlib.sha256(gz).hexdigest(), gz)
# Headers come from firebase.json (one source of truth with `firebase deploy`), e.g. the Content-Security-Policy.
fb = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "firebase.json")))
headers = [{"glob": h["source"].lstrip("/") or "**", "headers": {x["key"]: x["value"] for x in h["headers"]}}
           for h in fb["hosting"].get("headers", [])]
ver = call("POST", f"{BASE}/sites/{site}/versions", {"config": {"headers": headers}})
vname = ver["name"]
pop = call("POST", f"{BASE}/{vname}:populateFiles", {"files": {k: v[0] for k, v in files.items()}})
byhash = {v[0]: v[1] for v in files.values()}
for h in pop.get("uploadRequiredHashes", []):
    call("POST", f"{pop['uploadUrl']}/{h}", raw=byhash[h], ctype="application/octet-stream")
call("PATCH", f"{BASE}/{vname}?update_mask=status", {"status": "FINALIZED"})
call("POST", f"{BASE}/sites/{site}/releases?versionName={vname}", {})
print(f"Deployed to site '{site}': https://{site}.web.app ({len(files)} files)")
