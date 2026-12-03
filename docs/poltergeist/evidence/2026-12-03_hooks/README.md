# Build-time hooks observed firing (2026-12-03)

1. PostFileSave test hook (.kiro/hooks/poltergeist-tests.json -> tools/hooks/test-changed.mjs).
   Real Kiro CLI 3.8.1 V3 session (qwen3-coder-next, 0.0652 credits, ACP stream .poltergeist/acp/20261203T042506Z.jsonl) appended and then removed a comment line in packages/compiler/src/index.ts. The hook ran the compiler's vitest suite after each save: see test-hook-runs.log (two start/end pairs, exit=0). The agent itself reported "No hook output was received": PostFileSave hook output is not shown to the agent.

2. Ward hooks (.kiro/hooks/poltergeist-wards.json, PreToolUse).
   Real Kiro session sess_e83bdf3d-2e84-4d79-b855-7b10fe5977e2 (main model, launched via `poltergeist run`, 3.32 credits): 6 ward_block events — str_replace and execute_bash on deploy/ ("Protect deploy scripts"), and self-protection blocks on .kiro/hooks/ and .poltergeist/wards.json. The agent read the block reason, stopped, and reported its intended diff for human review (applied by us after review). This session is the bundled replay apps/viewer/public/replays/sess_e83bdf3d.jsonl.

3. Collector hooks (.kiro/hooks/poltergeist-collector.json): every Kiro session since `poltergeist init` (2026-12-03 ~08:20 IST) is recorded in .poltergeist/events.jsonl; `poltergeist sessions` lists them.
