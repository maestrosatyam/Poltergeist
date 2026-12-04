One ward fix from the re-probe (packages/ward only). Thermal rule: heavy commands via `bash tools/heavy.sh <cmd>` (never nested). Hard cap 25 minutes; nothing else.
Interpreters that read their program from stdin get past the ward (exit 0 under a ward on infra/):
  python3 - <<'EOF'
  open("infra/a","w").write("x")
  EOF
and `node <<'EOF' … writeFileSync("infra/a",…) … EOF`, and `echo 'open("infra/a","w")' | python3`. This is a very common agent idiom. Rule: when a segment runs an interpreter (python, python3, python3.x, node, perl, ruby) whose program comes from stdin (argument `-`, or no script argument, fed by a heredoc or a pipe), treat the heredoc body / piped text as interpreter code: block when it mentions a warded path, a self-protected path, or `allow`, with the usual "Ask the user" reason. Must still allow `python3 - <<'EOF'\nprint(1)\nEOF`. Add unit tests.
Gates (fixed, do not edit): `bash tools/ward-acceptance.sh` must end "failures: 0" (110 cases, 4 new); still green: `bash tools/acceptance/ward-pass.sh`, `bash tools/acceptance/hooks-block.sh`, `bash tools/acceptance/hook-fail-closed.sh`, `bash tools/heavy.sh npm test --silent` (root). Paste outputs. Do not run npm install. Do not edit tools/. Never use pkill -f or pattern kills.
