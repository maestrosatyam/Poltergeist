# Poltergeist Ward Protection

Before editing a file, call `list_wards` to check for active wards. If a ward covers the target path, stop and ask the user before proceeding.

## Why wards exist

Wards protect critical paths from accidental modification. A warded path may contain production configuration, secrets, infrastructure-as-code, or other files that require explicit human approval before any agent writes to them.

## Workflow

1. WHEN planning to write to a file, CALL `list_wards()` via the Medium MCP server.
2. IF the target path falls under a warded directory, STOP and ask the user: "Path `<path>` is protected by ward `<name>`. Proceed?"
3. IF the user confirms, proceed with the write. IF the user declines, do not write to that path.
4. IF no ward covers the path, proceed normally.

## Note

The ward hook will block the write if you attempt it without asking. Calling `list_wards` first prevents the block and gives the user control.
