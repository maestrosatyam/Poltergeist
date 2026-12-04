#!/usr/bin/env bash
# Acceptance (review tooling): "use it in your own project" the way a user would, with no link back to this repo.
# 1) npm pack every workspace (packages/* and apps/viewer) from the built tree,
# 2) install only those tarballs into a fresh git project in /tmp, 3) no file in its node_modules may point into this repo,
# 4) `poltergeist init` and `poltergeist doctor` exit 0, 5) the generated ward hook blocks a write under a warded path (exit 2)
# and allows one outside it (exit 0), 6) the generated collector hook appends one event, 7) `poltergeist watch` serves the
# viewer (index.html and a sprite byte-identical to apps/viewer/dist).
# Usage: tools/acceptance/pack-install.sh   (run `npm run build` first; heavy steps go through tools/heavy.sh)
set -u
SRC="$(cd "$(dirname "$0")/../.." && pwd)"; H="bash $SRC/tools/heavy.sh"
W=$(mktemp -d /tmp/pack-install.XXXX); mkdir -p "$W/tgz" "$W/proj"; trap '[ -n "${WP:-}" ] && kill $WP 2>/dev/null' EXIT
fail=0; check(){ if [ "$2" = 0 ]; then echo "ok   $1"; else echo "FAIL $1"; fail=$((fail+1)); fi; }
for d in "$SRC"/packages/*/ "$SRC/apps/viewer/"; do (cd "$d" && npm pack --silent --pack-destination "$W/tgz" >/dev/null 2>&1) || { echo "FAIL npm pack $d"; fail=$((fail+1)); }; done
ls "$W/tgz"
cd "$W/proj" && git init -q && npm init -y >/dev/null && mkdir -p deploy docs && echo "x" > deploy/a.py && echo "x" > docs/a.md
$H npm install --silent --no-audit --no-fund "$W"/tgz/*.tgz >/dev/null 2>&1; check "npm install of the tarballs" $?
links=$(find node_modules -type l -exec readlink -f {} \; 2>/dev/null | grep -c "^$SRC" || true)
check "no node_modules link into the source repo ($links)" $([ "$links" = 0 ] && echo 0 || echo 1)
npx --no-install poltergeist init >init.log 2>&1; check "poltergeist init" $?
mkdir -p .poltergeist; cat > .poltergeist/wards.json <<'J'
{ "version": 1, "wards": [ { "id": "ward-pack-install", "name": "Protect deploy", "paths": ["deploy/"] } ] }
J
WCMD=$(python3 -c "import json;h=json.load(open('.kiro/hooks/poltergeist-wards.json'));print(h['hooks'][0]['action']['command'])" 2>/dev/null)
CCMD=$(python3 -c "
import json,glob
for f in glob.glob('.kiro/hooks/*.json'):
  for h in json.load(open(f)).get('hooks',[]):
    c=h.get('action',{}).get('command','')
    if 'collector' in c and h.get('trigger')=='PostToolUse': print(c); raise SystemExit
" 2>/dev/null)
ev(){ printf '{"hook_event_name":"%s","cwd":"%s","session_id":"pack-install","tool_name":"fs_write","tool_input":{"path":"%s","text":"x"}}' "$1" "$W/proj" "$2"; }
ev PreToolUse deploy/b.py | bash -c "$WCMD" >/dev/null 2>&1; rc=$?; check "ward hook blocks deploy/b.py (rc=$rc)" $([ $rc = 2 ] && echo 0 || echo 1)
ev PreToolUse docs/b.md | bash -c "$WCMD" >/dev/null 2>&1; rc=$?; check "ward hook allows docs/b.md (rc=$rc)" $([ $rc = 0 ] && echo 0 || echo 1)
before=$(wc -l < .poltergeist/events.jsonl 2>/dev/null || echo 0)
ev PostToolUse docs/b.md | bash -c "$CCMD" >/dev/null 2>&1
after=$(wc -l < .poltergeist/events.jsonl 2>/dev/null || echo 0)
check "collector hook appends one event ($before -> $after)" $([ -n "$CCMD" ] && [ $((after-before)) = 1 ] && echo 0 || echo 1)
npx --no-install poltergeist doctor >doctor.log 2>&1; check "poltergeist doctor" $?
PORT=$((42000 + RANDOM % 9000)); npx --no-install poltergeist watch --port $PORT >watch.log 2>&1 & WP=$!; sleep 4
curl -fsS "http://127.0.0.1:$PORT/" 2>/dev/null | grep -q "Poltergeist"; check "watch serves the viewer" $?
REF="$SRC/apps/viewer/dist/assets/sprites/character-ghost.png"
got=$(curl -fsS "http://127.0.0.1:$PORT/assets/sprites/character-ghost.png" 2>/dev/null | sha1sum | cut -c1-40); want=$(sha1sum < "$REF" | cut -c1-40)
check "watch serves a sprite byte-identical" $([ "$got" = "$want" ] && echo 0 || echo 1)
if [ $fail = 0 ]; then rm -rf "$W"; else echo "workdir kept: $W"; fi; echo "failures: $fail"; [ $fail = 0 ]
