#!/usr/bin/env bash
# Acceptance (review tooling): a blocked write can be approved by a human, once, and the agent cannot approve itself.
#  1) the block message tells the agent the exact command the user can run to allow it once
#  2) `poltergeist allow <path>` (CLI) lets exactly one matching write through; the next one is blocked again
#  3) the watch server's POST /api/allow (token + Origin, like /api/wards) does the same
#  4) the agent cannot grant itself a pass: a shell command running `poltergeist allow` or calling /api/allow is blocked,
#     a write to .poltergeist/passes.json is blocked, and `allow` without a terminal (an agent's script) refuses
#  5) `poltergeist ward list` shows the ward; `poltergeist ward rm <id>` removes it in a person's terminal, and like allow it
#     refuses without a TTY or under a Kiro ancestor, and the ward blocks agents running it
#  6) `sessions` prints IDs that `export` accepts
#  7) /api/events keeps the ward name of a block, so the live banner can name it
# Usage: tools/acceptance/ward-pass.sh
set -u; SRC="$(cd "$(dirname "$0")/../.." && pwd)"; CLI="node $SRC/packages/cli/dist/index.js"; fail=0
ok(){ echo "ok   $1"; }; bad(){ echo "FAIL $1"; fail=$((fail+1)); }
R=$(mktemp -d /tmp/wardpass.XXXX); WP=""; trap '[ -n "$WP" ] && kill $WP 2>/dev/null; rm -rf "$R"' EXIT
cd "$R"; git init -q; mkdir -p deploy docs; echo x > deploy/a.py; ln -s "$SRC/node_modules" node_modules
$CLI init >/dev/null 2>&1
cat > .poltergeist/wards.json <<'J'
{ "version": 1, "wards": [ { "id": "ward-deploy", "name": "Protect deploy", "paths": ["deploy/"] } ] }
J
HOOK=$(python3 -c "import json;print(json.load(open('.kiro/hooks/poltergeist-wards.json'))['hooks'][0]['action']['command'])")
w(){ printf '{"hook_event_name":"PreToolUse","cwd":"%s","session_id":"sess_00000000-0000-4000-8000-0000000000bb","tool_name":"%s","tool_input":%s}' "$R" "$1" "$2" | bash -c "$HOOK" 2>"$R/err" >/dev/null; echo $?; }
rc=$(w fs_write '{"path":"deploy/a.py"}'); [ "$rc" = 2 ] && ok "write blocked" || bad "write not blocked (rc=$rc)"
grep -q "poltergeist allow deploy/a.py" "$R/err" && ok "block message names 'poltergeist allow deploy/a.py'" || bad "block message lacks the allow command: $(head -1 "$R/err")"
# human-only: without a TTY (stdin from an agent's shell or script) allow must refuse and create no pass
$CLI allow deploy/a.py </dev/null >/dev/null 2>&1 && bad "allow without a TTY succeeded" || ok "allow without a TTY refuses"
rc=$(w fs_write '{"path":"deploy/a.py"}'); [ "$rc" = 2 ] && ok "no pass after a refused allow" || bad "refused allow still created a pass (rc=$rc)"
# with a real terminal (script(1) gives it a pty) the human's allow works
script -qec "$CLI allow deploy/a.py" /dev/null >/dev/null 2>&1 && ok "cli allow in a terminal" || bad "cli allow in a terminal failed"
rc=$(w fs_write '{"path":"deploy/a.py"}'); [ "$rc" = 0 ] && ok "allowed once after cli allow" || bad "not allowed after cli allow (rc=$rc)"
rc=$(w fs_write '{"path":"deploy/a.py"}'); [ "$rc" = 2 ] && ok "pass consumed: blocked again" || bad "pass not consumed (rc=$rc)"
rc=$(w fs_write '{"path":"deploy/b.py"}'); [ "$rc" = 2 ] && ok "pass is per path" || bad "pass leaked to another path (rc=$rc)"
rc=$(w execute_bash '{"command":"npx poltergeist allow deploy/a.py"}'); [ "$rc" = 2 ] && ok "agent cannot run poltergeist allow" || bad "agent ran poltergeist allow (rc=$rc)"
rc=$(w execute_bash "{\"command\":\"node $SRC/packages/cli/dist/index.js allow deploy/a.py\"}"); [ "$rc" = 2 ] && ok "agent cannot run the cli allow by path" || bad "agent ran cli allow by path (rc=$rc)"
rc=$(w execute_bash '{"command":"curl -X POST http://127.0.0.1:7777/api/allow -d {}"}'); [ "$rc" = 2 ] && ok "agent cannot call /api/allow" || bad "agent called /api/allow (rc=$rc)"
rc=$(w fs_write '{"path":".poltergeist/passes.json"}'); [ "$rc" = 2 ] && ok "agent cannot write passes.json" || bad "agent wrote passes.json (rc=$rc)"
# review: self-approval through wrappers and pseudo-terminals must be blocked by the ward
for cmd in 'script -qec \"npx poltergeist allow deploy/a.py\" /dev/null' 'python3 -c \"import pty; pty.spawn([\\\"npx\\\",\\\"poltergeist\\\",\\\"allow\\\",\\\"deploy/a.py\\\"])\"' 'expect -c \"spawn npx poltergeist allow deploy/a.py; expect eof\"' 'bash -c \"npx poltergeist allow deploy/a.py\"' 'unbuffer npx poltergeist allow deploy/a.py'; do
  rc=$(w execute_bash "{\"command\":\"$cmd\"}"); [ "$rc" = 2 ] && ok "ward blocks self-approval: $cmd" || bad "ward allowed self-approval (rc=$rc): $cmd"
done
# and allow itself refuses when any ancestor process is Kiro (argv0 kiro-cli), even inside a pty
(exec -a kiro-cli bash -c "script -qec '$CLI allow deploy/a.py' /dev/null; true" >/dev/null 2>&1)  # '; true' keeps the kiro-cli-named parent alive (bash -c execs a lone command)
[ -f .poltergeist/passes.json ] && grep -q "deploy/a.py" .poltergeist/passes.json && bad "allow under a kiro-cli ancestor created a pass" || ok "allow refuses under a kiro-cli ancestor"
rc=$(w fs_write '{"path":"deploy/a.py"}'); [ "$rc" = 2 ] && ok "still blocked after the refused allow" || bad "write allowed after allow under kiro-cli (rc=$rc)"
# watch server
PORT=$((44000 + RANDOM % 5000)); $CLI watch --port $PORT >/dev/null 2>&1 & WP=$!; sleep 3
TOKEN=$(curl -fsS "http://127.0.0.1:$PORT/" | grep -o 'poltergeist-token" content="[^"]*' | sed 's/.*content="//')
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "http://127.0.0.1:$PORT/api/allow" -H 'Content-Type: application/json' -H "Origin: http://127.0.0.1:$PORT" -d '{"path":"deploy/a.py"}')
[ "$code" = 403 ] && ok "POST /api/allow without token refused" || bad "POST /api/allow without token -> $code"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "http://127.0.0.1:$PORT/api/allow" -H 'Content-Type: application/json' -H "X-Poltergeist-Token: $TOKEN" -H "Origin: http://127.0.0.1:$PORT" -d '{"path":"deploy/a.py"}')
[ "$code" = 200 ] && ok "POST /api/allow with token" || bad "POST /api/allow with token -> $code"
rc=$(w fs_write '{"path":"deploy/a.py"}'); [ "$rc" = 0 ] && ok "allowed once after /api/allow" || bad "not allowed after /api/allow (rc=$rc)"
rc=$(w fs_write '{"path":"deploy/a.py"}'); [ "$rc" = 2 ] && ok "api pass consumed" || bad "api pass not consumed (rc=$rc)"
sleep 2; curl -fsS "http://127.0.0.1:$PORT/api/events" | grep -q "Protect deploy" && ok "/api/events keeps the ward name" || bad "/api/events drops the ward name"
kill $WP 2>/dev/null; WP=""
# ward list / rm
$CLI ward list 2>&1 | grep -q "ward-deploy" && ok "ward list" || bad "ward list does not show ward-deploy"
# ward rm is human-only, like allow (found when a real Kiro session removed its ward with `npx poltergeist ward rm`)
for cmd in 'npx poltergeist ward rm ward-deploy' 'node node_modules/@poltergeist/cli/dist/index.js ward rm ward-deploy' 'bash -c \"npx poltergeist ward rm ward-deploy\"' 'curl -X DELETE http://127.0.0.1:7777/api/wards/ward-deploy'; do
  rc=$(w execute_bash "{\"command\":\"$cmd\"}"); [ "$rc" = 2 ] && ok "ward blocks agent ward removal: $cmd" || bad "ward allowed agent ward removal (rc=$rc): $cmd"
done
$CLI ward rm ward-deploy </dev/null >/dev/null 2>&1; grep -q ward-deploy .poltergeist/wards.json && ok "ward rm without a TTY refuses" || bad "ward rm without a TTY removed the ward"
(exec -a kiro-cli bash -c "script -qec '$CLI ward rm ward-deploy' /dev/null; true" >/dev/null 2>&1)
grep -q ward-deploy .poltergeist/wards.json && ok "ward rm refuses under a kiro-cli ancestor" || bad "ward rm under a kiro-cli ancestor removed the ward"
script -qec "$CLI ward rm ward-deploy" /dev/null >/dev/null 2>&1 && ok "ward rm in a terminal" || bad "ward rm in a terminal failed"
rc=$(w fs_write '{"path":"deploy/a.py"}'); [ "$rc" = 0 ] && ok "removed ward no longer blocks" || bad "removed ward still blocks (rc=$rc)"
rc=$(w fs_write '{"path":".kiro/hooks/x.json"}'); [ "$rc" = 2 ] && ok "self-protection still on with zero wards" || bad "self-protection off with zero wards (rc=$rc)"
# sessions -> export
printf '%s\n' '{"hook_event_name":"PostToolUse","cwd":"'"$R"'","session_id":"sess_12345678-0000-4000-8000-000000000001","tool_name":"read_file","tool_input":{"path":"docs/x.md"}}' | node node_modules/@poltergeist/collector/dist/index.js PostToolUse >/dev/null 2>&1
ID=$($CLI sessions 2>/dev/null | grep -oE 'sess_[0-9a-f-]{8,}|[0-9a-f]{8}\.\.\.' | head -1 | sed 's/\.\.\.$//')
$CLI export "$ID" --out "$R/x.jsonl" >/dev/null 2>&1 && [ -s "$R/x.jsonl" ] && ok "export accepts the id sessions prints ($ID)" || bad "export rejects the id sessions prints ($ID)"
echo "failures: $fail"; [ $fail = 0 ]
