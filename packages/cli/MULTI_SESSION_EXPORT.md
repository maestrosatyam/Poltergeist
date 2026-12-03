# Multi-Session Export Feature

This document describes the multi-session export functionality added to `@poltergeist/cli`.

## Commands Added

### `poltergeist sessions`
Lists all sessions in the event log with metadata:
- Session ID (8-char prefix, skipping "sess_")
- Start/end time (local + ISO)
- Duration
- Event count
- Ward block count
- Whether ACP stream exists

Example output:
```
Session: f8c962a7...
  Start:  2/12/2026, 11:51:35 am (2026-12-02T06:21:35.206Z)
  End:    2/12/2026, 12:03:42 pm (2026-12-02T06:33:42.876Z)
  Duration: 12m 7s
  Events:   116
  Blocks:   0
  ACP:      [ ]
```

### `poltergeist export --since <time> --until <time> [options]`
Exports events from multiple sessions within a time window.

**Required arguments:**
- `--since <ISO time|epoch ms>` - Window start time
- `--until <ISO time|epoch ms>` - Window end time

**Optional arguments:**
- `--sessions id1,id2,...` - Filter to specific session IDs (comma-separated)
- `--name <slug>` - Output file name (default: `window-<start>-<end>`)
- `--out <dir>` - Output directory (default: `.`)
- `--manifest <path>` - Path to manifest.json to update
- `--description <text>` - Description for manifest entry

**Name validation:**
- Must match regex `^[a-z0-9-]{1,64}$`
- Only lowercase letters, numbers, and hyphens
- Maximum 64 characters

## Features

### Time Window Selection
Events are filtered by timestamp (inclusive):
```bash
poltergeist export --since 2026-12-02T06:21:35.000Z --until 2026-12-02T06:35:00.000Z
```

Supports both ISO 8601 strings and epoch milliseconds:
```bash
poltergeist export --since 1796192495000 --until 1796193300000
```

### Session Filtering
Further filter to specific sessions within the window:
```bash
poltergeist export \
  --since 2026-12-02T06:21:35.000Z \
  --until 2026-12-02T07:00:00.000Z \
  --sessions sess_f8c962a7,sess_7006ddc6
```

### ACP Enrichment
Automatically merges ACP stream data from `.poltergeist/acp/*.jsonl`:
- Matches tool events by session, tool name, path, and timestamp (within 2s)
- Copies `agentSubtaskId` from ACP events into hook event's `agent.id`
- Uses the existing `merge()` function from `@poltergeist/reducer`

### Event Preservation
- Each event keeps its original session ID
- Agent attribution stays per session (a ghost per session+agent in the viewer)
- Original timestamp and sequence order maintained
- Events from multiple sessions are interleaved by timestamp

### Manifest Management
Optionally update a manifest file for bundled replays:
```bash
poltergeist export \
  --since 2026-12-02T06:21:35.000Z \
  --until 2026-12-02T06:35:00.000Z \
  --name build-session \
  --manifest replays/manifest.json \
  --description "Parallel build sessions"
```

Manifest format:
```json
[
  {
    "file": "build-session.jsonl",
    "sessions": [
      "sess_f8c962a7-9c00-45a4-b352-1571ad3c393c",
      "sess_8bb41b44-c5ca-4b74-b312-fad13bd5f877"
    ],
    "date": "2026-12-02T06:21:35.000Z",
    "description": "Parallel build sessions",
    "tree": {
      "root": "Devpost-Kiroween-2026",
      "folders": { "packages": 52, "apps": 119 },
      "files": 245
    }
  }
]
```

## Output Files

Each export creates two files:
1. `<name>.jsonl` - Normalized events, one per line
2. `<name>.tree.json` - Repository tree metadata

## Implementation

### New Files
- `packages/cli/src/sessions.ts` - Session listing functionality
- `packages/cli/src/export.test.ts` - Multi-session export tests
- `packages/cli/src/sessions.test.ts` - Session listing tests

### Modified Files
- `packages/cli/src/index.ts` - Added `sessions` command and window export routing
- `packages/cli/src/export.ts` - Added `exportWindow()` and helper functions
- `packages/cli/package.json` - Added `@poltergeist/reducer` dependency

### Dependencies
- `@poltergeist/schema` - Event parsing and normalization
- `@poltergeist/reducer` - ACP/hook event merging

## Tests

Comprehensive test coverage includes:
- Time window filtering
- Session list filtering
- ACP enrichment
- Name validation
- Manifest creation and updates
- Window boundary conditions
- ISO time parsing
- Empty window handling
- Interleaved multi-session events

All tests pass with 100% coverage of new functionality.

## Usage Examples

### Export a time range
```bash
poltergeist export \
  --since 2026-12-02T06:00:00.000Z \
  --until 2026-12-02T07:00:00.000Z \
  --name morning-work
```

### Export specific sessions
```bash
poltergeist export \
  --since 1796192495000 \
  --until 1796196095000 \
  --sessions sess_abc123,sess_def456 \
  --name parallel-builds
```

### Export with manifest
```bash
poltergeist export \
  --since 2026-12-02T06:21:35.000Z \
  --until 2026-12-02T06:35:00.000Z \
  --name demo-replay \
  --out replays \
  --manifest replays/manifest.json \
  --description "Demo showing parallel ward blocks"
```

## Rationale

This feature addresses the need to export and replay work that spans multiple parallel Kiro sessions, which is common when:
- Building packages in parallel (e.g., 4 headless sessions at once)
- Running concurrent tasks
- Demonstrating multi-agent review

The exported replays maintain session boundaries, allowing the viewer to show multiple ghosts moving through the codebase simultaneously.
