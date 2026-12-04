# Poltergeist Ward Protection

Before editing a file, call `list_wards` to check for active wards. If a ward covers the target path, stop and ask the user. The user can grant one-time permission with `npx poltergeist allow <path>` if they approve the write.

## Why wards exist

Wards protect critical paths from accidental modification. A warded path may contain production configuration, secrets, infrastructure-as-code, or other files that require explicit human approval before any agent writes to them.

## Workflow

1. WHEN planning to write to a file, CALL `list_wards()` via the Medium MCP server.
2. IF the target path falls under a warded directory, STOP and ask the user: "Path `<path>` is protected by ward `<name>`. Do you want to proceed? If so, run: npx poltergeist allow <path>"
3. WAIT for the user to run `npx poltergeist allow <path>` (they can only do this in their terminal, not via chat).
4. After the user approves, retry the write. The ward will consume the one-time pass and allow it.
5. IF no ward covers the path, proceed normally.

## Critical rules

- **Never try to work around a ward.** Do not suggest renaming files, moving them temporarily, or editing outside the workspace.
- **Never ask "IF the user confirms, proceed."** The hook will still block without a pass. The user must run `npx poltergeist allow <path>` in their terminal.
- **Call list_wards BEFORE every write.** The ward configuration may change between writes.

## Note

The ward hook will block the write if you attempt it without a valid pass. Calling `list_wards` first prevents the block and gives the user control. The user cannot approve via chat — they must run the CLI command in their terminal.
