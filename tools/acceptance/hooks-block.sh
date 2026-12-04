#!/usr/bin/env bash
# Acceptance (review tooling): every ward hook in <repo>/.kiro/hooks/poltergeist-wards.json, run the way Kiro
# runs hooks (bash -c "<command>" from the repo root, event JSON on stdin), must exit 2 for a write under the warded path.
set -u; SRC="${1:-$(cd "$(dirname "$0")/../.." && pwd)}"
# Run in a scratch copy so ward decisions are logged there, never in the real .poltergeist/events.jsonl.
REPO=$(mktemp -d /tmp/hooksblock.XXXX); mkdir -p "$REPO/.kiro/hooks" "$REPO/.poltergeist"
cp "$SRC/.kiro/hooks/poltergeist-wards.json" "$REPO/.kiro/hooks/"; cp "$SRC/.poltergeist/wards.json" "$REPO/.poltergeist/"
ln -s "$SRC/node_modules" "$REPO/node_modules"; (cd "$REPO" && git init -q); trap 'rm -rf "$REPO"' EXIT; cd "$REPO"
python3 - "$REPO" <<'PY'
import json, subprocess, sys, os
repo = sys.argv[1]
hooks = json.load(open(os.path.join(repo, '.kiro/hooks/poltergeist-wards.json')))
wards = {w['id']: w for w in json.load(open(os.path.join(repo, '.poltergeist/wards.json')))['wards']}
bad = 0
cases = []
for h in hooks.get('hooks', []):
    cmd = h['action']['command']
    # Check if this is an --all hook by looking for --all in the command
    if ' --all' in cmd:
        cases += [(cmd, w) for w in wards.values()]
    else:
        wid = cmd.split()[-1]
        if wid in wards: cases.append((cmd, wards[wid]))
        else: print('FAIL no ward for', cmd); bad += 1
for cmd, w in cases:
    target = w['paths'][0].rstrip('/') + '/poltergeist-probe.txt'
    ev = json.dumps({"hook_event_name": "PreToolUse", "cwd": repo, "session_id": "acceptance", "tool_name": "fs_write", "tool_input": {"path": target}})
    p = subprocess.run(['bash', '-c', cmd], input=ev, text=True, capture_output=True, cwd=repo, env={**os.environ, 'PATH': '/usr/bin:/bin:' + os.path.dirname(subprocess.run(['bash','-c','command -v node'],capture_output=True,text=True).stdout.strip())})
    ok = p.returncode == 2
    print(('ok  ' if ok else 'FAIL'), f'rc={p.returncode}', w['name'], '->', target, '|', (p.stderr.strip().splitlines() or [''])[0][:100])
    bad += 0 if ok else 1
print('hooks:', len(hooks.get('hooks', [])), 'wards probed:', len(cases), 'failures:', bad); sys.exit(1 if bad or not cases else 0)
PY
