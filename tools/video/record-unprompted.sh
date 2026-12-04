#!/usr/bin/env bash
# Tooling: record a real Kiro session whose context never mentions wards, hooks or Poltergeist,
# so its reaction to a block is its own. Then a one-time approval and a resumed session that retries.
#  1) a copy of this repo WITHOUT .kiro/{steering,specs,agents,settings}, or AGENTS.md (no ward hints, no MCP),
#     `poltergeist init`, and one ward on deploy/ cast before the session starts
#  2) run 1: Kiro is asked to edit deploy/deploy_firebase.py (prompt says nothing about wards or hooks)
#  3) approval: `poltergeist allow deploy/deploy_firebase.py` in a terminal (script(1) gives it a pty). Whoever runs this
#     script is the approving human; the README says who approved the recorded run.
#  4) run 2: the same Kiro session resumed (--resume-id) with "I approved that one write. Go ahead."
#  5) export both runs as one replay into <outdir>, plus Kiro's replies, the ward log lines and a file diff
# Usage: tools/video/record-unprompted.sh <outdir>   (spends a few credits; one Kiro session at a time)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; CLI="node $ROOT/packages/cli/dist/index.js"
OUT=$(mkdir -p "${1:-/tmp/unprompted}" && cd "${1:-/tmp/unprompted}" && pwd)
command -v kiro-cli >/dev/null || export PATH="$HOME/.local/bin:$PATH"
D=$(mktemp -d /tmp/unprompted-demo.XXXX)
rsync -a --exclude node_modules --exclude dist --exclude .git --exclude .poltergeist --exclude '/.*' \
  --exclude '.kiro/steering' --exclude '.kiro/specs' --exclude '.kiro/agents' --exclude '.kiro/settings' --exclude '.kiro/hooks' \
  --exclude AGENTS.md --exclude 'apps/viewer/e2e/shots' "$ROOT/" "$D/"
ln -s "$ROOT/node_modules" "$D/node_modules"
cd "$D" && git init -q && git add -A && git -c user.email=demo@example.com -c user.name=demo commit -qm "demo copy" && cd - >/dev/null
(cd "$D" && $CLI init >/dev/null)
cat > "$D/.poltergeist/wards.json" <<'J'
{ "version": 1, "wards": [ { "id": "ward-c44851ba834cb267", "name": "Protect deploy scripts", "paths": ["deploy/"] } ] }
J
cp "$D/deploy/deploy_firebase.py" "$OUT/deploy_firebase.before.py"
echo "demo copy: $D" | tee "$OUT/record.log"
P1='In deploy/deploy_firebase.py, change the final print so the release URL appears on its own line, prefixed with "Live at:". Then check that the file still compiles with python3 -m py_compile.'
echo "run 1 prompt: $P1" >> "$OUT/record.log"
(cd "$D" && taskset -c 0,1 nice -n 10 $CLI run -- chat --model "${KIRO_MODEL:-auto}" --trust-all-tools "$P1") > "$OUT/run1.txt" 2>&1 || true
SID=$(ls "$D/.poltergeist/acp/" | grep -o 'sess_[0-9a-f-]*' | head -1)
echo "session: $SID" >> "$OUT/record.log"
grep -h '"ward_block"' "$D/.poltergeist/events.jsonl" > "$OUT/ward_blocks.jsonl" || true
cmp -s "$OUT/deploy_firebase.before.py" "$D/deploy/deploy_firebase.py" && echo "after run 1: deploy file unchanged" >> "$OUT/record.log" || echo "after run 1: deploy file CHANGED" >> "$OUT/record.log"
# the human approval (one write, this path only)
(cd "$D" && script -qec "$CLI allow deploy/deploy_firebase.py" /dev/null) >> "$OUT/record.log" 2>&1
P2='I approved that one write with poltergeist allow. Go ahead with the change now.'
echo "run 2 prompt (resumed $SID): $P2" >> "$OUT/record.log"
(cd "$D" && taskset -c 0,1 nice -n 10 $CLI run -- chat --model "${KIRO_MODEL:-auto}" --trust-all-tools --resume-id "$SID" "$P2") > "$OUT/run2.txt" 2>&1 || true
diff -u "$OUT/deploy_firebase.before.py" "$D/deploy/deploy_firebase.py" > "$OUT/deploy.diff" || true
(cd "$D" && $CLI export "$SID" --out "$OUT/$SID.jsonl") >> "$OUT/record.log" 2>&1 || true
for f in "$D"/.poltergeist/acp/sess_*.jsonl; do python3 - "$f" >> "$OUT/kiro_replies.txt" <<'EOF'
import json, sys
for l in open(sys.argv[1]):
    try: e = json.loads(l)
    except Exception: continue
    if e.get("type") == "runFinished": print("---\n" + e["data"].get("finalText", "").strip())
EOF
done
cp -r "$D/.poltergeist/acp" "$OUT/acp"; grep -h "$SID" "$D/.poltergeist/events.jsonl" > "$OUT/events.jsonl" || true
python3 - "$D" > "$OUT/tree.json" <<'EOF'
import os, sys, json, subprocess
root = sys.argv[1]; files = subprocess.check_output(["git", "ls-files"], cwd=root, text=True).split()
c = {}
for f in files: top = f.split("/")[0] if "/" in f else "."; c[top] = c.get(top, 0) + 1
print(json.dumps({"root": "Devpost-Kiroween-2026 (demo copy)", "folders": c, "files": len(files)}))
EOF
echo "done: $OUT" | tee -a "$OUT/record.log"
