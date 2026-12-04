#!/usr/bin/env bash
# Release gate (review tooling): copy the working tree to a fresh folder (no node_modules, dist,
# .git or logs), then npm ci, build, unit tests, acceptance scripts, the viewer's draw-a-ward check and the live-mode checks.
# Heavy steps run through tools/heavy.sh (laptop powers off near 95 C). Exit 0 only if everything passes.
set -u
SRC="$(cd "$(dirname "$0")/../.." && pwd)"
F=$(mktemp -d /tmp/release-check.XXXX)
echo "fresh copy: $F"
rsync -a --exclude node_modules --exclude dist --exclude .git --exclude 'apps/viewer/e2e/shots' \
  --exclude '.poltergeist/*' --include '.poltergeist/wards.json' "$SRC/" "$F/"
mkdir -p "$F/.poltergeist"; cp "$SRC/.poltergeist/wards.json" "$F/.poltergeist/" 2>/dev/null
cd "$F" && git init -q
H="bash $SRC/tools/heavy.sh"
fail=0
step(){ echo "== $1"; shift; if "$@"; then echo "   PASS"; else echo "   FAIL"; fail=$((fail+1)); fi; }
step "no absolute paths" bash tools/acceptance/no-abs-paths.sh
step "npm ci"           $H npm ci --silent
step "build"            $H npm run build --silent
step "unit tests"       $H npm test --silent
step "ward acceptance"  $H tools/ward-acceptance.sh
step "hooks block"      $H tools/acceptance/hooks-block.sh "$F"
step "exactly-once"     $H tools/acceptance/watch-exactly-once.sh
step "doctor"           node packages/cli/dist/index.js doctor
PORT=$((41000 + RANDOM % 9000))
(cd apps/viewer && npx vite preview --port $PORT --strictPort >/dev/null 2>&1 & echo $! > /tmp/release-check-preview.pid)
sleep 4
step "viewer draw-a-ward" env WATCHDOG_MS=400000 taskset -c 0,1 nice -n 10 bash -c "node tools/acceptance/viewer-draw-ward.mjs http://localhost:$PORT $F/vdw > $F/vdw.json && python3 -c 'import json,sys; sys.exit(0 if json.load(open(sys.argv[1])).get(\"e2e_ok\") is True else 1)' $F/vdw.json"
step "axe-core in a real browser" taskset -c 0,1 nice -n 10 node tools/acceptance/axe-check.mjs http://localhost:$PORT
step "hosted build under Firebase CSP" taskset -c 0,1 nice -n 10 node tools/acceptance/csp-check.mjs
step "judge view (art, block moment, ghosts)" taskset -c 0,1 nice -n 10 node tools/acceptance/judge-visual.mjs http://localhost:$PORT
step "crafted replay cannot inject script" taskset -c 0,1 nice -n 10 node tools/acceptance/xss-replay.mjs http://localhost:$PORT
step "phone first screen (iPhone 13)" taskset -c 0,1 nice -n 10 node tools/acceptance/phone-first.mjs http://localhost:$PORT
step "keyboard: shortcuts never steal keys" taskset -c 0,1 nice -n 10 node tools/acceptance/keyboard-input.mjs http://localhost:$PORT
step "layout (phone, tablet, desktop)" taskset -c 0,1 nice -n 10 node tools/acceptance/layout-check.mjs http://localhost:$PORT
kill $(ss -Htlpn "sport = :$PORT" | grep -o "pid=[0-9]*" | cut -d= -f2) "$(cat /tmp/release-check-preview.pid)" 2>/dev/null  # vite outlives its npm exec parent
step "live drag-to-ward" $H node tools/acceptance/live-drag.mjs
step "live: human approves one write" $H node tools/acceptance/live-allow.mjs
step "live e2e"         $H node apps/viewer/e2e/live.e2e.mjs
step "ward hook fails closed"  bash tools/acceptance/hook-fail-closed.sh
step "adding a ward never weakens wards" node tools/acceptance/ward-store.mjs
step "allow once, ward list/rm" bash tools/acceptance/ward-pass.sh
step "pack + install in a fresh project" bash tools/acceptance/pack-install.sh
if [ "$fail" = 0 ]; then rm -rf "$F"; echo "== failures: 0  (fresh copy removed)"; else echo "== failures: $fail  (fresh copy kept at $F)"; fi
[ "$fail" = 0 ]
