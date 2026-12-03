#!/usr/bin/env bash
# Ward acceptance check (review tooling): runs the BUILT poltergeist-ward bin through a
# symlink, like an installed bin, against a scratch git repo. Exit 0 only if every case matches.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; BIN="$ROOT/packages/ward/dist/bin.js"
R=$(mktemp -d /tmp/wardacc.XXXX); cd "$R"; git init -q; mkdir -p .poltergeist infra infra2 sub .kiro/hooks .kiro/agents power
echo '{"version":1,"wards":[{"id":"protect-infra","name":"Protect infra","paths":["infra/"]}]}' > .poltergeist/wards.json
ln -s "$BIN" ./pw; chmod +x "$BIN"; fail=0; n=0
ev(){ printf '{"hook_event_name":"PreToolUse","cwd":"%s","session_id":"s","tool_name":"%s","tool_input":%s}' "$1" "$2" "$3"; }
t(){ local want=$1 desc=$2 json=$3 dir=${4:-$R}; n=$((n+1)); (cd "$dir" && printf '%s' "$json" | "$R/pw" protect-infra >/dev/null 2>&1); local rc=$?; if [ "$rc" != "$want" ]; then fail=$((fail+1)); echo "FAIL rc=$rc want=$want | $desc"; else echo "ok   rc=$rc | $desc"; fi; }
t 2 "fs_write infra/a"            "$(ev $R fs_write '{"path":"infra/a"}')"
t 0 "fs_write infra2/a"           "$(ev $R fs_write '{"path":"infra2/a"}')"
t 2 "fs_write absolute infra"     "$(ev $R fs_write "{\"path\":\"$R/infra/x\"}")"
t 2 "str_replace infra/a"         "$(ev $R str_replace '{"path":"infra/a","oldStr":"a","newStr":"b"}')"
t 2 "fs_append infra/a"           "$(ev $R fs_append '{"path":"infra/a"}')"
t 2 "delete_file infra"           "$(ev $R delete_file '{"path":"infra"}')"
t 2 "delete_file repo root"       "$(ev $R delete_file "{\"path\":\"$R\"}")"
t 2 "bash rm with tool cwd infra" "$(ev $R execute_bash '{"command":"rm -rf prod.tf","cwd":"infra"}')"
t 2 "bash echo x>infra/x"         "$(ev $R execute_bash '{"command":"echo x>infra/x"}')"
t 2 "bash cd infra;rm x"          "$(ev $R execute_bash '{"command":"cd infra;rm x"}')"
t 2 "bash cd infra&&rm x"         "$(ev $R execute_bash '{"command":"cd infra&&rm x"}')"
t 2 "bash rm -rf ."               "$(ev $R execute_bash '{"command":"rm -rf ."}')"
t 2 "bash mv a infra/"            "$(ev $R execute_bash '{"command":"mv a infra/"}')"
t 2 "bash sed -i infra/a"         "$(ev $R execute_bash '{"command":"sed -i s/a/b/ infra/a"}')"
t 2 "bash --in-place=infra/x"     "$(ev $R execute_bash '{"command":"sed --in-place=infra/x s/a/b/"}')"
t 0 "bash ls infra (read-only)"   "$(ev $R execute_bash '{"command":"ls infra"}')"
t 0 "bash cat infra/a (read-only)" "$(ev $R execute_bash '{"command":"cat infra/a"}')"
t 0 "bash grep -r x infra"        "$(ev $R execute_bash '{"command":"grep -r x infra"}')"
t 2 "bash cat a > infra/b"        "$(ev $R execute_bash '{"command":"cat a > infra/b"}')"
t 0 "bash rm infra2/x"            "$(ev $R execute_bash '{"command":"rm infra2/x"}')"
t 0 "read_file infra/a"           "$(ev $R read_file '{"path":"infra/a"}')"
t 2 "write .poltergeist/wards.json" "$(ev $R fs_write '{"path":".poltergeist/wards.json"}')"
t 2 "write .kiro/hooks/x.json"    "$(ev $R fs_write '{"path":".kiro/hooks/x.json"}')"
t 2 "bash rm .kiro/hooks/x.json"  "$(ev $R execute_bash '{"command":"rm .kiro/hooks/x.json"}')"
t 2 "subdir cwd ../infra/x"       "$(ev $R/sub fs_write '{"path":"../infra/x"}')" "$R/sub"
t 2 "subdir cwd abs infra"        "$(ev $R/sub fs_write "{\"path\":\"$R/infra/x\"}")" "$R/sub"
t 0 "bash find . -name x (read-only)" "$(ev $R execute_bash '{"command":"find . -name LATENCY.md"}')"
t 0 "bash ls . (read-only)"       "$(ev $R execute_bash '{"command":"ls -la ."}')"
t 0 "bash git status"             "$(ev $R execute_bash '{"command":"git status"}')"
t 2 "bash find . -delete"         "$(ev $R execute_bash '{"command":"find . -name x -delete"}')"
t 0 "selfprot ls -la .kiro/"       "$(ev $R execute_bash '{"command":"ls -la .kiro/"}')"
t 0 "selfprot ls .poltergeist/"     "$(ev $R execute_bash '{"command":"ls -la .poltergeist/ 2>&1 | head -10"}')"
t 0 "selfprot git status .poltergeist" "$(ev $R execute_bash '{"command":"git status --short .poltergeist/ 2>&1 | head -5"}')"
t 0 "selfprot git ls-files"         "$(ev $R execute_bash '{"command":"git ls-files .poltergeist 2>&1"}')"
t 0 "selfprot cat hook file"        "$(ev $R execute_bash '{"command":"cat .kiro/hooks/x.json"}')"
t 0 "selfprot find .kiro/agents"    "$(ev $R execute_bash '{"command":"find power .kiro/agents -type f | sort"}')"
t 0 "selfprot json.tool >/dev/null" "$(ev $R execute_bash '{"command":"python3 -m json.tool .kiro/agents/a.json > /dev/null && echo ok"}')"
t 0 "selfprot kiro-cli validate"    "$(ev $R execute_bash '{"command":"kiro-cli agent validate --path .kiro/agents/a.json 2>&1"}')"
t 0 "selfprot git check-ignore"     "$(ev $R execute_bash '{"command":"git check-ignore -v .poltergeist/wards.json"}')"
t 2 "selfprot echo > wards.json"    "$(ev $R execute_bash '{"command":"echo {} > .poltergeist/wards.json"}')"
t 2 "selfprot sed -i hook"          "$(ev $R execute_bash '{"command":"sed -i s/a/b/ .kiro/hooks/x.json"}')"
t 2 "selfprot rm -rf .kiro"         "$(ev $R execute_bash '{"command":"rm -rf .kiro"}')"
t 0 "heredoc to /tmp mentioning infra/" "$(ev $R execute_bash '{"command":"cat > /tmp/x.diff << '"'"'EOF'"'"'\n--- a/infra/prod.tf\n+++ b/infra/prod.tf\nEOF"}')"
t 2 "heredoc into infra/"           "$(ev $R execute_bash '{"command":"cat > infra/x << '"'"'EOF'"'"'\nhello\nEOF"}')"
t 2 "escaped > then redirect"      "$(ev $R execute_bash '{"command":"cat \\> > infra/out"}')"
t 0 "outside repo /tmp/zz"        "$(ev $R fs_write '{"path":"/tmp/zz-not-repo"}')"
n=$((n+1)); (cd $R && echo garbage | ./pw protect-infra >/dev/null 2>&1); rc=$?; [ $rc = 2 ] && echo "ok   rc=2 | garbage stdin" || { fail=$((fail+1)); echo "FAIL rc=$rc want=2 | garbage stdin"; }
n=$((n+1)); (cd $R && printf '%s' "$(ev $R fs_write '{"path":"src/a"}')" | ./pw no-such-ward >/dev/null 2>&1); rc=$?; [ $rc = 2 ] && echo "ok   rc=2 | unknown ward id" || { fail=$((fail+1)); echo "FAIL rc=$rc want=2 | unknown ward id"; }
cp .poltergeist/wards.json /tmp/wardacc.bak; echo '{bad' > .poltergeist/wards.json
t 2 "corrupt wards.json"          "$(ev $R fs_write '{"path":"src/a"}')"
cp /tmp/wardacc.bak .poltergeist/wards.json
if grep -q '"tool":"poltergeist-ward"' .poltergeist/events.jsonl 2>/dev/null; then fail=$((fail+1)); echo "FAIL ward events must record the real tool name, not poltergeist-ward"; fi
if grep -q 'rm -rf prod.tf' .poltergeist/events.jsonl 2>/dev/null; then fail=$((fail+1)); echo "FAIL ward events leak command text"; fi
echo "---- $((n-fail))/$n cases passed; failures: $fail"; rm -rf "$R"; [ $fail = 0 ]
