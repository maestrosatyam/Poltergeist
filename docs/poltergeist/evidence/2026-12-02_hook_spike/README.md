# Hook spike, 2026-12-02 (run by we to verify Poltergeist's foundations; real Kiro run)

Command (scratch folder /tmp/polt-hooktest, not this repo):
`kiro-cli chat --v3 --no-interactive --trust-all-tools --trust-workspace --model qwen3-coder-next --output-format stream-json "<7-step prompt>"`
Kiro CLI 3.8.1, engine v3, exit 0, 25 s, metered 0.0996 credits (from the run's own `metadata` event).

Files: `poltergeist.json` (hook file: one logger per trigger + one ward), `log.py`, `ward.py`, `events.jsonl` (22 hook events; environment-variable dump removed), `ward.jsonl`, `acp_stream_excerpt.jsonl` (tool calls, messages, run metadata only).

## Observed
- Fired in headless V3 with `--trust-workspace`: UserPromptSubmit, SessionStart, PreToolUse, PostToolUse, PostFileCreate, PostFileSave, SubagentStop, Stop.
- Not observed: SessionEnd, PostFileDelete (the agent deleted via `rm` in the shell, which is not a file event), PreTaskExec/PostTaskExec (no spec task ran).
- Hook file `version` used: `"v1"`. (The HearthCue hook uses `"1.0"` and was never seen firing; headless runs there also defaulted to the v2 engine.)
- tool_input shapes: `read_file {path, offset, limit}`, `fs_write {path, text}`, `str_replace {path, oldStr, newStr, replace_all}`, `execute_bash {command, description, cwd, run_in_background}`, `invoke_sub_agent {name, prompt}`.
- File events carry `file_path`.
- **Ward worked**: PreToolUse on `^(fs_write|fs_append|str_replace|delete_file)$`, exit 2 with a stderr reason. `infra/prod.tf` was never created; no PostToolUse for it; the agent quoted the reason and continued with the other steps.
- **Gap**: shell commands bypass a write ward (`rm notes/hello.txt` ran via `execute_bash`). A real ward must also inspect `execute_bash.command` (heuristic, documented as such).
- **Attribution**: hook events from the sub-agent carry the parent `session_id` and no agent field; only bracketing between `invoke_sub_agent` and `SubagentStop` identifies them. The ACP stream (`--output-format stream-json`) tags the sub-agent's tool calls with `_meta.kiro.agentSubtaskId`, so CLI runs get exact per-subagent attribution.

## Not verified yet
Kiro IDE payloads; Kiro Crew; spec task events; parallel sub-agents; Windows/macOS.
