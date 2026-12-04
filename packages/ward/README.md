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

The ward tokenizer uses heuristics to extract file paths from shell commands. The following patterns **are analyzed** with recursive inspection:

- **Shell wrappers**: `bash -c`, `sh -c`, `zsh -c`, `eval`, commands are recursively analyzed
- **Interpreter wrappers**: `python* -c`, `node -e`, `perl -e`, `ruby -e` code is checked for file writes mentioning protected paths
- **Variable substitution**: `D=infra; echo > $D/a` and `export D=infra && cp a $D/` track and substitute variables
- **Pipelines with xargs**: `echo infra/a | xargs rm` checks both sides of the pipe

The following patterns **are not fully analyzed** and may allow paths to bypass wards:

- **Globs**: Patterns like `infr*` or `infra/*.tf` are not expanded
- **Complex subshells**: Nested command substitution `` `cmd` `` and `$(cmd)` beyond simple wrappers
- **Dynamically constructed paths**: Paths built from string concatenation in interpreter code

For complex commands with these patterns, the ward may not detect violations. When in doubt, ask the user explicitly before proceeding.

## Self-Protection

Wards automatically protect the following paths from all agents:

- `.poltergeist/` — All Poltergeist state including ward configuration and event logs
- `.kiro/hooks/` — Kiro hook directory (prevents agents from disarming their own guardrails)
- `node_modules/@poltergeist/` — Poltergeist packages (prevents agents from overwriting ward binaries)

These paths are protected regardless of configured ward definitions. Self-protection blocks apply even when no user-defined wards are configured.

### Self-Approval Prevention

Wards block attempts by agents to approve themselves:

- Any shell command whose text includes `poltergeist allow`, `/api/allow`, or the CLI path with `allow` is blocked
- This includes commands inside shell wrappers (`bash -c "npx poltergeist allow..."`) and pseudo-terminals (`script`, `expect`, `pty.spawn`)
- The `poltergeist allow` CLI command itself refuses to run when:
  - Not in an interactive terminal (TTY check)
  - Any ancestor process is `kiro-cli`, `kiro-cli-chat`, or `kiro` (walks `/proc/<pid>/stat` parent chain)

This is a guardrail for agents' normal tools and common shell idioms, not a sandbox against an agent running arbitrary code it wrote to a file.

## Fail-Closed Behavior

The ward fails closed (blocks the operation and exits with code 2) in the following cases:

- Corrupt or invalid `wards.json` when ward hooks are installed
- Unknown ward ID referenced in hook configuration  
- Unparsable stdin JSON
- Ward package not installed (`node_modules/@poltergeist/ward` missing)
- Write tool with null `tool_input` (cannot judge the operation)

When a ward hook is installed but the ward package is missing (e.g., a fresh clone before `npm ci`), the hook command fails closed with exit code 2 and a clear error message directing the user to run `npm ci && npm run build`.

## Supported Patterns

The tokenizer **does** handle:

- Quoted strings: `"infra/prod.tf"`, `'infra/prod.tf'`
- Shell operators and command sequencing: `;`, `&&`, `||`, `|`, `>`, `>>`, `<`, `&`
- Multiple redirections: checks every redirect target in a command
- Redirect variants: `>`, `>>`, `>|`, `1>`, `2>`, `1>>`, `2>>`
- cd tracking: `cd infra; rm x`, `cd infra && rm x`, `cd sub && echo > ../infra/x`
- Glued options: `dd of=path`, `curl -opath`, `wget -Opath`, `git --output=path`, `sed --in-place=path`
- Git repo-wide rewrites: `git checkout -- .`, `git reset --hard`, `git clean -fdx`
- Find destructive actions: `-execdir`, `-ok`, `-fprint`, `-delete`, `-exec`
- Symlink resolution: Resolves symlinks in target paths before matching
- Backslash escapes: Preserves backslash in tokens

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
