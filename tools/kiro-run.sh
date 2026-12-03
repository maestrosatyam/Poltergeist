#!/usr/bin/env bash
# Run one headless Kiro CLI V3 session in this repo, keep its ACP event stream for
# Poltergeist replays, and print the credits it used. (Tooling, not product code.)
# Thermal: the laptop powers off near 95 C; Kiro and every command it spawns run on 2 cores at nice 10.
# Usage: tools/kiro-run.sh <model> "<prompt>" [extra kiro-cli args...]
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
model="$1"; prompt="$2"; shift 2
mkdir -p "$root/.poltergeist/acp"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
out="$root/.poltergeist/acp/$stamp.jsonl"
cd "$root"
set +e
taskset -c "${KIRO_CPUS:-0,1}" nice -n 10 kiro-cli chat --v3 --no-interactive --trust-all-tools --trust-workspace \
  --model "$model" --output-format stream-json "$@" "$prompt" > "$out" 2> "$out.stderr"
rc=$?
set -e
python3 - "$out" "$rc" <<'EOF'
import json, sys
path, rc = sys.argv[1], sys.argv[2]
credits, final, status = 0.0, "", "?"
for line in open(path):
    try: e = json.loads(line)
    except Exception: continue
    d = e.get("data") or {}
    if e.get("type") == "metadata":
        credits += sum(u.get("value", 0) for u in d.get("meteringUsage", []))
    if e.get("type") == "runFinished":
        final, status = d.get("finalText", ""), d.get("status", "?")
    if e.get("type") == "runError":
        status = "error: " + json.dumps(d)[:300]
print(f"exit={rc} status={status} credits={credits:.4f} stream={path}")
print(final[-3000:])
EOF
