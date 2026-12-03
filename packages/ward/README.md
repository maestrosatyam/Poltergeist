# @poltergeist/ward

Poltergeist ward guardrail for protecting sensitive paths from agent modifications.

## Overview

The ward package provides path-based guardrails that block Kiro from modifying protected directories and files. Wards are defined in `.poltergeist/wards.json` and enforced through Kiro's PreToolUse hook.

## Read-Only vs Destructive Commands

Wards classify shell commands to allow read-only operations on warded paths while blocking destructive ones. This classification is shared by both user-defined wards and self-protection.

### Read-Only (Always Allowed)

| Command | Notes |
|---------|-------|
| `ls`, `cat`, `head`, `tail`, `less` | File reading |
| `grep`, `rg` | Search tools |
| `wc`, `stat`, `file` | File metadata |
| `find` (without `-delete` or `-exec`) | Directory traversal |
| `git status`, `git diff`, `git log`, `git show` | Git inspection |
| `git ls-files`, `git check-ignore`, `git blame` | Git file listing |
| `git rev-parse`, `git describe` | Git metadata |

### Destructive (Blocked on Warded Paths)

| Command | Notes |
|---------|-------|
| `rm`, `rmdir`, `mv`, `shred`, `truncate` | File deletion/modification |
| `find -delete`, `find -exec` | Destructive find operations |
| `git rm`, `git clean` | Git file deletion |
| `sed -i`, `awk -i` | In-place file modification |
| Output redirection (`>`, `>>`) to warded paths | Writes to files |

This classification applies to both user-configured wards and self-protection paths (`.poltergeist/wards.json`, `.kiro/hooks/`).

## Heuristic Limits

The ward tokenizer uses heuristics to extract file paths from shell commands. The following patterns **are not analyzed** and may allow paths to bypass wards:

- **Globs**: Patterns like `infr*` or `infra/*.tf` are not expanded
- **Variables**: `$VAR`, `${VAR}`, `$PATH` are not evaluated
- **Command substitution**: `` `cmd` `` and `$(cmd)` are not recursively parsed
- **eval and scripts**: `eval "rm -rf infra"` and script file contents are not analyzed
- **Indirect operations**: Operations that modify paths through non-path arguments

For complex commands with these patterns, the ward may not detect violations. When in doubt, ask the user explicitly before proceeding.

## Self-Protection

Wards automatically protect the following paths from all agents:

- `.poltergeist/wards.json` — The ward configuration itself
- `.kiro/hooks/` — Kiro hook directory (prevents agents from disarming their own guardrails)

These paths are protected regardless of configured ward definitions.

## Fail-Closed Behavior

The ward fails closed (blocks the operation) in the following cases:

- Corrupt or invalid `wards.json` when ward hooks are installed
- Unknown ward ID referenced in hook configuration
- Unparsable stdin JSON
- Missing wards.json when a ward hook is configured

The **only** allow case when wards.json is missing is when no ward hooks are configured (wards are not in use).

## Supported Patterns

The tokenizer **does** handle:

- Quoted strings: `"infra/prod.tf"`, `'infra/prod.tf'`
- Shell operators: `;`, `&&`, `||`, `|`, `>`, `>>`, `<`, `&`
- Redirections: `echo x>infra/x`, `cat >infra/file`
- cd patterns: `cd infra; rm x`, `cd infra && rm x`
- --opt=path patterns: `sed --in-place=infra/x`
- Backslash escapes: `rm in\fra/x` (preserves backslash, does not convert to forward slash)

## Case Sensitivity

Ward matching is:

- **Case-sensitive** on Linux
- **Case-insensitive** on macOS (darwin) and Windows (win32)

## Example wards.json

```json
{
  "version": 1,
  "wards": [
    {
      "id": "infra-guard",
      "name": "Infrastructure Protection",
      "paths": ["infra/"]
    },
    {
      "id": "config-guard",
      "name": "Config Protection",
      "paths": ["config/prod/", ".env.production"]
    }
  ]
}
```

## Ancestor Deletion

Deleting an ancestor of a warded directory is blocked. For example, if `infra/` is warded:

- `delete_file infra/prod.tf` → blocked
- `rm -rf infra` → blocked
- `rm -rf .` → blocked (deletes the repo root, ancestor of `infra/`)
- `rm -rf infra/..` → blocked (resolves to repo root)

## Usage

Wards are enforced through Kiro's PreToolUse hook. The `poltergeist-ward` CLI is invoked automatically by the hook system:

```bash
poltergeist-ward <ward-id>
```

The CLI reads PreToolUse JSON from stdin, checks the operation against configured ward paths, and exits with:

- **0** — Allow (operation does not violate the ward)
- **2** — Block (operation violates the ward or ward configuration is invalid)

The agent receives the exit code and a stderr message explaining the block reason.
