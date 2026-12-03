---
inclusion: always
---

# Privacy — Paths Not Contents

Poltergeist records what agents *do*, not what they *read or write*. This is a hard constraint, not a preference.

## What to Store

| Field | Store? |
|-------|--------|
| File paths (repo-relative) | Yes |
| Tool names | Yes |
| Timestamps | Yes |
| Agent identities (kind, id, name) | Yes |
| Exit codes / ok flag | Yes |
| Ward decision (block/allow) | Yes |
| Ward name and blocked path | Yes |
| Session and sub-agent IDs | Yes |
| `detail` (≤ 300 chars, structured) | Yes |

## What to Drop

| Field | Action |
|-------|--------|
| `fs_write.text` | Drop before storing |
| `str_replace.oldStr` | Drop before storing |
| `str_replace.newStr` | Drop before storing |
| `fs_append.text` | Drop before storing |
| `PostToolUse.tool_response` body | Drop before storing |
| `UserPromptSubmit.prompt` | Drop by default |

## Prompt Text

Prompt text is opt-in only. When prompt logging is disabled (the default), the collector MUST omit the `prompt` field from `UserPromptSubmit` events entirely — not redact it, not hash it, not truncate it.

When prompt logging is explicitly enabled by the user, the prompt text MAY be stored in the event log. This setting MUST be a deliberate user action, not a flag that defaults to on.

## Rationale

The event log may be committed to version control or shared with teammates. Storing file contents would leak source code and secrets. Storing prompt text would leak confidential instructions and conversations. The activity record — which agent touched which file, when, and with what tool — is sufficient for the product's purpose without any of the content.

## MCP Server

The Medium MCP server inherits these constraints. Tool responses MUST contain only paths, tool names, timestamps, agent identities, and decision outcomes. If a query result would require returning file contents to be useful, return the path and direct the caller to read the file directly.
