# Interpreter Stdin Bypass Fix

## Problem
Interpreters (python3, node, perl, ruby) reading their program from stdin could bypass ward protection. These patterns were not detected:

1. **Heredoc to interpreter**: `python3 - <<EOF ... EOF` or `node <<EOF ... EOF`
2. **Pipe to interpreter**: `echo 'code' | python3`
3. **Stdin dash argument**: `python3 -` with code piped in

This allowed agents to write to warded paths by embedding file writes in interpreter code fed through stdin, bypassing the ward's command analysis.

## Solution
Added detection for interpreter stdin patterns in `packages/ward/src/index.ts`:

### Changes Made

1. **New Detection Functions**:
   - `isInterpreterStdin()`: Detects when an interpreter is reading from stdin (via `-` argument or heredoc)
   - `extractHeredocBody()`: Extracts the heredoc body content from a command
   - `extractPipedInput()`: Extracts piped input to an interpreter from `echo 'code' | interpreter` patterns

2. **Enhanced `recursivelyCheckCommandForWardedPaths()`**:
   - Added early checks before segment splitting to detect:
     - Heredoc patterns: `/(python3?|node|perl|ruby)\s+(-\s+)?<<\s*['"]?([A-Z_]+)['"]?\s*\n([\s\S]*?)\n\3/`
     - Pipe patterns: `/echo\s+['"](.+?)['"]\\s*\|\\s*(python3?|node|perl|ruby)(\s|$)/`
   - Extracts the interpreter code and checks it against `interpreterCodeMentionsProtectedPaths()`

3. **Extended `detectWrapper()` Function**:
   - Now returns a third wrapper type: `'stdin'`
   - Includes `stdinContent` field for the extracted code
   - Handles interpreters with or without explicit `-` argument

4. **Code Analysis**:
   - `interpreterCodeMentionsProtectedPaths()` checks if interpreter code contains:
     - File write patterns: `open(...,'w')`, `writeFile()`, `fopen()`, `>`
     - String literals matching warded paths or self-protection paths
     - The `allow` keyword near poltergeist-related terms (self-approval attempt)

### Test Coverage

Added 8 new unit tests in `packages/ward/src/index.test.ts`:
- Python heredoc writing to warded path → blocks
- Node heredoc writing to warded path → blocks
- Echo piped to Python with warded path → blocks
- Python heredoc without file writes → allows
- Python heredoc mentioning self-protection paths → blocks
- Node heredoc with `allow` keyword → blocks
- Python reading script file (not stdin) → allows
- Python `-c` with no file access → allows

Added 4 new acceptance tests in `tools/ward-acceptance.sh`:
- `python3 - <<EOF writes infra` → exit 2 (blocked)
- `node <<EOF writes infra` → exit 2 (blocked)
- `echo code | python3 (infra)` → exit 2 (blocked)
- `python3 - <<EOF print` → exit 0 (allowed)

### Verification

All tests pass:
- ✓ 68/68 ward unit tests
- ✓ 110/110 ward acceptance tests
- ✓ All package tests (181 total)
- ✓ All acceptance gates (ward-pass, hooks-block, hook-fail-closed)

## Behavior

**Before**: Agents could bypass wards by piping code to interpreters:
```bash
python3 - <<'EOF'
open("infra/prod.tf","w").write("resource { ... }")
EOF
```

**After**: Ward detects the heredoc body, identifies the file write to `infra/prod.tf`, and blocks with:
```
Blocked by ward 'Protect infra': execute_bash under infra/ is not allowed. Ask the user.
```

## Edge Cases Handled

1. **Read-only interpreter code**: `python3 - <<EOF\nprint(1)\nEOF` → allowed (no file writes)
2. **Nested quotes in piped code**: `echo 'open("infra/a","w")' | python3` → blocked
3. **Multiple heredocs**: Each heredoc is checked independently
4. **Interpreter with script file**: `python3 script.py` → not affected (existing logic)
5. **Interpreter with -c flag**: `python3 -c "code"` → existing logic handles this

## Files Modified

- `packages/ward/src/index.ts`: Core detection and blocking logic
- `packages/ward/src/index.test.ts`: Unit tests for new functionality
- `tools/ward-acceptance.sh`: 4 new acceptance test cases (already present, now passing)

## Credits Spent

This fix was implemented in a non-interactive Kiro CLI session. Credits recorded in `docs/poltergeist/release/KIRO_USAGE.md`.
