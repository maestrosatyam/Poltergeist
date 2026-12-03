---
inclusion: always
---

# Event Contract

The normalised event schema is the **only** contract between Poltergeist packages. Every package that produces or consumes events MUST use the types and parser exported from `packages/schema`. Do not define local event shapes.

## Normative Schema

```
{
  v: 1,
  ts: number,          // Unix epoch milliseconds
  source: "hook" | "acp",
  session: string,
  agent: {
    kind: "main" | "subagent" | "unknown",
    id?: string,
    name?: string
  },
  kind:
    "session_start" | "prompt" | "tool_pre" | "tool_post" |
    "file_create" | "file_save" | "file_delete" |
    "subagent_stop" | "task_pre" | "task_post" |
    "ward_block" | "ward_allow" | "stop" | "session_end" | "unknown",
  tool?: string,
  op?: "read" | "write" | "shell" | "subagent" | "other",
  paths: string[],     // repo-relative POSIX paths
  ok?: boolean,
  detail?: string,     // ≤ 300 characters
  raw_ref?: string
}
```

## Rules

- `paths` MUST be POSIX-style strings relative to the repository root. Never absolute.
- `detail` MUST NOT exceed 300 characters. Truncate before storing if necessary.
- Unknown `hook_event_name` values map to `kind: "unknown"`. Never throw on unknown input.
- Sub-agent attribution: events that arrive between a `tool_pre` for `invoke_sub_agent` and the matching `subagent_stop` are `agent.kind = "subagent"`. When brackets overlap, use `agent.kind = "unknown"` — never guess.
- ACP stream events carrying `_meta.kiro.agentSubtaskId` use that value as `agent.id`.

## Observed Kiro CLI 3.8.1 Hook Payload Shapes

These are the confirmed input shapes the collector and ward receive on stdin:

- Every event: `hook_event_name`, `cwd`, `session_id`
- Tool events: `tool_name`, `tool_input`, and on PostToolUse `tool_response`
- `read_file`: `{ path, offset, limit }`
- `fs_write`: `{ path, text }`
- `str_replace`: `{ path, oldStr, newStr, replace_all }`
- `execute_bash`: `{ command, description, cwd, run_in_background }`
- `invoke_sub_agent`: `{ name, prompt }`
- File events: `file_path`
- `SubagentStop`: `agent_id`, `agent_name`, `last_assistant_message`
- `UserPromptSubmit`: `prompt`

Fixture files from the verified hook spike are in `docs/poltergeist/evidence/2026-12-02_hook_spike/`. Use them as test fixtures.
