#!/usr/bin/env bash
# Acceptance (review tooling): the ward hook command that `init` writes fails CLOSED when the ward package is
# missing (a clone opened in Kiro before `npm ci`): a write must get exit 2 with a message that says how to fix it,
# never exit 1 (which Kiro treats as "warn and allow"). `init` also writes an empty wards.json and `doctor` passes after it.
# Usage: tools/acceptance/hook-fail-closed.sh
set -u; SRC="$(cd "$(dirname "$0")/../.." && pwd)"; fail=0
R=$(mktemp -d /tmp/hookfc.XXXX); trap 'rm -rf "$R"' EXIT; cd "$R"; git init -q; mkdir -p deploy
ln -s "$SRC/node_modules" node_modules
node "$SRC/packages/cli/dist/index.js" init >/dev/null 2>&1 || { echo "FAIL init"; fail=$((fail+1)); }
[ -f .poltergeist/wards.json ] && echo "ok   init wrote .poltergeist/wards.json" || { echo "FAIL init wrote no .poltergeist/wards.json"; fail=$((fail+1)); }
node "$SRC/packages/cli/dist/index.js" doctor >doctor.log 2>&1 && echo "ok   doctor passes right after init" || { echo "FAIL doctor right after init:"; grep -i fail doctor.log | head -3; fail=$((fail+1)); }
CMD=$(python3 -c "import json;print(json.load(open('.kiro/hooks/poltergeist-wards.json'))['hooks'][0]['action']['command'])")
# installed: a normal block (exit 2) must carry only the ward's reason, never the "not installed" hint, and doctor must pass with a ward
mkdir -p .poltergeist; echo '{"version":1,"wards":[{"id":"ward-deploy","name":"Protect deploy","paths":["deploy/"]}]}' > .poltergeist/wards.json
EVB='{"hook_event_name":"PreToolUse","cwd":"'"$R"'","session_id":"s","tool_name":"fs_write","tool_input":{"path":"deploy/a.py"}}'
outb=$(printf '%s' "$EVB" | bash -c "$CMD" 2>&1 >/dev/null); rcb=$?
if [ $rcb = 2 ] && printf '%s' "$outb" | grep -q "Protect deploy" && ! printf '%s' "$outb" | grep -qi "not installed"; then echo "ok   installed block: ward reason only"; else echo "FAIL installed block rc=$rcb, stderr: $(printf '%s' "$outb" | tr '\n' ' ' | head -c 200)"; fail=$((fail+1)); fi
node "$SRC/packages/cli/dist/index.js" doctor >doctor2.log 2>&1 && echo "ok   doctor passes with one ward" || { echo "FAIL doctor with one ward: $(grep -A1 FAIL doctor2.log | head -2 | tr '\n' ' ')"; fail=$((fail+1)); }
rm node_modules
EV='{"hook_event_name":"PreToolUse","cwd":"'"$R"'","session_id":"s","tool_name":"fs_write","tool_input":{"path":"src/a.ts"}}'
out=$(printf '%s' "$EV" | bash -c "$CMD" 2>&1 >/dev/null); rc=$?
if [ $rc = 2 ] && printf '%s' "$out" | grep -qiE "npm (ci|install)|not installed"; then echo "ok   ward missing -> exit 2 with fix hint"; else echo "FAIL ward missing -> rc=$rc, stderr: $(printf '%s' "$out" | head -2)"; fail=$((fail+1)); fi
echo "failures: $fail"; [ $fail = 0 ]
