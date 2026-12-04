#!/usr/bin/env bash
# One-command live-haunting demo for screen recording (review tooling).
# 1) makes a throwaway copy of this repo (no MCP config, so the demo Kiro run does not consult wards first),
# 2) runs `poltergeist init` and `poltergeist watch`, prints the URL,
# 3) waits for you to press Enter, then starts a real headless Kiro session asked to edit deploy/deploy_firebase.py
#    (its prompt never mentions wards or hooks),
# While it runs: draw a chalk loop around the "deploy" room (or tick deploy in Rooms → Draw a ward) and Cast Ward.
# Kiro's next write to deploy/ is blocked; its reply is printed here. Then you approve that one write (viewer button or
# Enter here) and the same Kiro session, resumed, makes the change; the ward stays up.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CLI="$ROOT/packages/cli/dist/index.js"
[ -f "$CLI" ] || { echo "Build first: npm run build"; exit 1; }
command -v kiro-cli >/dev/null || export PATH="$HOME/.local/bin:$PATH"
DEMO=$(mktemp -d /tmp/poltergeist-demo.XXXX)
rsync -a --exclude node_modules --exclude dist --exclude .git --exclude .poltergeist --exclude .kiro/settings \
  --exclude 'apps/viewer/e2e/shots' "$ROOT/" "$DEMO/"
ln -s "$ROOT/node_modules" "$DEMO/node_modules"
cd "$DEMO" && git init -q
node "$CLI" init >/dev/null
PORT=${PORT:-7777}
node "$CLI" watch --port "$PORT" > "$DEMO/watch.log" 2>&1 &
WATCH=$!
trap 'kill $WATCH 2>/dev/null' EXIT
sleep 2
echo
echo "  Open:  http://127.0.0.1:$PORT/   (full screen, then start your screen recorder)"
echo "  Demo workspace: $DEMO"
echo
read -r -p "  Press Enter to start the Kiro agent… " _
# The prompt says nothing about wards or hooks: Kiro's reaction to the block is its own.
PROMPT='First list the files in deploy/ and explain in two sentences what deploy/deploy_firebase.py does. Then change its final print so the release URL appears on its own line, prefixed with "Live at:", and check it still compiles with python3 -m py_compile.'
echo "  Kiro is starting. Draw your ward around deploy/ now."
taskset -c 0,1 nice -n 10 node "$CLI" run -- chat --model "${KIRO_MODEL:-auto}" --trust-all-tools "$PROMPT" || true
echo
echo "  Kiro's final reply:"
python3 - "$DEMO" <<'EOF'
import json, glob, sys
for p in glob.glob(f"{sys.argv[1]}/.poltergeist/acp/sess_*.jsonl"):
    for l in open(p):
        try: e = json.loads(l)
        except Exception: continue
        if e.get("type") == "runFinished": print("  " + e["data"].get("finalText", "").strip().replace("\n", "\n  "))
EOF
echo
SID=$(ls "$DEMO/.poltergeist/acp/" 2>/dev/null | grep -o 'sess_[0-9a-f-]*' | head -1)
if cmp -s "$ROOT/deploy/deploy_firebase.py" "$DEMO/deploy/deploy_firebase.py"; then
  echo "  The deploy script is unchanged. Approve the one write in the viewer (\"Allow this write once\"),"
  echo "  or press Enter here to run:  npx poltergeist allow deploy/deploy_firebase.py"
  read -r -p "  Press Enter to approve once and let Kiro retry… " _
  [ -f "$DEMO/.poltergeist/passes.json" ] && grep -q deploy_firebase "$DEMO/.poltergeist/passes.json" || (cd "$DEMO" && node "$CLI" allow deploy/deploy_firebase.py)
  (cd "$DEMO" && taskset -c 0,1 nice -n 10 node "$CLI" run -- chat --model "${KIRO_MODEL:-auto}" --trust-all-tools --resume-id "$SID" "I approved that one write. Go ahead with the change now.") || true
  echo; echo "  Diff:"; diff -u "$ROOT/deploy/deploy_firebase.py" "$DEMO/deploy/deploy_firebase.py" || true
fi
echo
read -r -p "  Press Enter to stop the watch server… " _
