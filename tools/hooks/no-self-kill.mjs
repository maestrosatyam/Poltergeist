#!/usr/bin/env node
// PreToolUse guard (review tooling): block pattern-based process kills in agent shell commands.
// Two Kiro sessions killed themselves with `pkill -f "vite preview"` and `ps aux | grep … | xargs kill`:
// the patterns matched kiro-cli itself, whose command line contains the prompt text.
// Exit 2 = block (Kiro shows stderr to the agent). Exit 0 = allow. Never blocks on bad input.
let raw = '';
process.stdin.on('data', c => (raw += c));
process.stdin.on('end', () => {
  let ev;
  try { ev = JSON.parse(raw); } catch { process.exit(0); }
  if (ev?.tool_name !== 'execute_bash') process.exit(0);
  const cmd = String(ev?.tool_input?.command ?? '');
  const patterns = [
    /\bpkill\b/, /\bkillall\b/,
    /\bxargs\b[^|;&]*\bkill\b/,
    /\bkill\b[^|;&]*\$\(\s*(pgrep|pidof|ps)\b/,
    /\bkill\b[^|;&]*`\s*(pgrep|pidof|ps)\b/,
  ];
  if (patterns.some(p => p.test(cmd))) {
    process.stderr.write('Blocked by Poltergeist: pattern-based kills (pkill, killall, ps|grep|xargs kill, kill $(pgrep ...)) can match the Kiro agent\'s own process, because its command line contains your prompt. Start background processes with `cmd & echo $! > /tmp/name.pid` and stop them with `kill $(cat /tmp/name.pid)` or `kill <pid>`.\n');
    process.exit(2);
  }
  process.exit(0);
});
