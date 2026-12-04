# Design Document

## Overview

Poltergeist is a TypeScript monorepo (Node 22, npm workspaces) that records what Kiro agents do and replays those activities as a haunted mansion visualization. It operates on two event sources: Kiro workspace hooks (which fire on every tool use and can block writes) and the ACP stream from `kiro-cli --output-format stream-json` (which provides exact per-sub-agent attribution). These two sources are merged, attributed, and reduced to a `HouseState` that drives the Three.js viewer.

The design is organized around four concerns that must stay decoupled: event normalisation (schema), enforcement (ward), derivation of visual state (reducer), and presentation (viewer + CLI). The ward compiler is a pure function that produces a hook file from a ward definition; the round-trip equivalence between compiled hook output and direct ward evaluation is a core correctness guarantee.

Verified foundations from the 2026-12-02 hook spike (Kiro CLI 3.8.1, engine v3):
- Hooks fire in headless V3 with `--trust-workspace` for: `UserPromptSubmit`, `SessionStart`, `PreToolUse`, `PostToolUse`, `PostFileCreate`, `PostFileSave`, `SubagentStop`, `Stop`.
- A `PreToolUse` ward (exit 2 + stderr) blocked `fs_write infra/prod.tf`; the agent read the reason and continued.
- Sub-agent tool calls reach hooks under the parent session with no agent tag; the ACP stream tags them with `agentSubtaskId`.
- Shell commands bypass a file-write ward unless the ward also inspects `execute_bash.command` (documented heuristic).
- Hook file format requires `"version": "v1"` (not `"1.0"`).

---

## Architecture

### Monorepo Structure

```
packages/
  schema/        — NormalisedEvent type, parse(), attribute(); no I/O, no runtime deps
  collector/     — poltergeist-hook CLI; depends on schema
  ward/          — poltergeist-ward CLI + matchesWard/matchesBashWard; depends on schema
  compiler/      — compileWard() pure function; depends on schema
  reducer/       — step/reduceFrom/reduce/merge pure functions; depends on schema
  medium-mcp/    — stdio MCP server; depends on schema
  cli/           — poltergeist init/run/watch/export; depends on collector, ward, compiler, reducer, medium-mcp
apps/
  viewer/        — Vite + TypeScript + Three.js SPA; standalone (no packages/ deps at runtime)
power/           — Kiro power manifest, MCP registration, steering, skill
.kiro/
  agents/
    exorcist.md  — Exorcist custom agent definition
  hooks/         — bootstrap collector hook + generated ward hooks
```

### Dependency Graph

```
schema  ←── collector
        ←── ward
        ←── compiler
        ←── reducer  ←── cli
        ←── medium-mcp ←── cli
```

`schema` has no runtime dependencies beyond TypeScript standard library types. All packages that produce or consume events depend only on `schema`. `cli` is the integration layer. `apps/viewer` is built by Vite and loads event data from bundled files or a WebSocket; it does not `import` from `packages/` at build time (data flows as NDJSON, not module imports).

### Data Flow Pipeline

```
Kiro hooks  →  .poltergeist/events.jsonl    ─┐
kiro-cli ACP →  .poltergeist/acp/<sess>.jsonl  ─┤
                                               ▼
                               merge(hookEvents, acpEvents)
                                               │
                                               ▼
                               attribute(mergedEvents)
                                               │
                                               ▼
                               reduce(attributedEvents, t)
                                               │
                                               ▼
                                          HouseState
```

---

## Components and Interfaces

### packages/schema

The schema package is the single source of truth for the event contract. It exports TypeScript types and two pure functions. It has no I/O code and no runtime dependencies outside TypeScript standard library types.

```ts
// seq: ts * 1000 + (per-writer line counter % 1000); monotonically increasing within a writer process.
// Used for stable ordering when two events share the same ts.
export type NormalisedEvent = {
  v: 1
  seq: number
  ts: number                // Unix epoch milliseconds
  source: "hook" | "acp"
  session: string
  agent: {
    kind: "main" | "subagent" | "unknown"
    id?: string
    name?: string
  }
  kind:
    | "session_start" | "prompt" | "tool_pre" | "tool_post"
    | "file_create" | "file_save" | "file_delete"
    | "subagent_stop" | "task_pre" | "task_post"
    | "ward_block" | "ward_allow" | "stop" | "session_end" | "unknown"
  tool?: string
  op?: "read" | "write" | "shell" | "subagent" | "other"
  paths: string[]           // repo-relative POSIX paths
  ok?: boolean
  detail?: string           // ≤ 300 characters
  raw_ref?: string
}

// Total function — never throws for any input.
// Maps hook_event_name and tool_name to the appropriate kind and op.
// Sets kind: "unknown" for any unrecognised hook_event_name or non-JSON input.
// Drops fs_write.text, str_replace.oldStr/newStr, fs_append.text, tool_response body.
// Drops prompt unless the caller passes { logPrompt: true }.
// Truncates detail to 300 characters before returning.
export function parse(raw: unknown, opts?: { logPrompt?: boolean }): NormalisedEvent

// Pure attribution pass. Input must be sorted by (ts, seq).
// Assigns agent.kind = "subagent" to events within a tool_pre(invoke_sub_agent)…subagent_stop bracket.
// Propagates agent.name and agent.id from the subagent_stop event back to all events in the bracket.
// Sets agent.kind = "unknown" when brackets overlap or are ambiguous — never guesses.
// Sets agent.id from _meta.kiro.agentSubtaskId on ACP events.
export function attribute(events: NormalisedEvent[]): NormalisedEvent[]
```

**hook_event_name → kind mapping:**

| hook_event_name | kind | op |
|---|---|---|
| `SessionStart` | `session_start` | — |
| `UserPromptSubmit` | `prompt` | — |
| `PreToolUse` (read_file, glob_search, grep_search, file_search) | `tool_pre` | `read` |
| `PreToolUse` (fs_write, fs_append, str_replace, delete_file) | `tool_pre` | `write` |
| `PreToolUse` (execute_bash) | `tool_pre` | `shell` |
| `PreToolUse` (invoke_sub_agent) | `tool_pre` | `subagent` |
| `PreToolUse` (other) | `tool_pre` | `other` |
| `PostToolUse` | `tool_post` | (same logic as PreToolUse) |
| `PostFileCreate` | `file_create` | `write` |
| `PostFileSave` | `file_save` | `write` |
| `PostFileDelete` | `file_delete` | `write` |
| `SubagentStop` | `subagent_stop` | — |
| `PreTaskExec` | `task_pre` | — |
| `PostTaskExec` | `task_post` | — |
| `Stop` | `stop` | — |
| `SessionEnd` | `session_end` | — |
| (anything else) | `unknown` | — |

### packages/collector

The collector is the `poltergeist-hook <TRIGGER>` CLI entry point. It reads a single JSON object from stdin, calls `parse()`, and appends one line to `.poltergeist/events.jsonl` using a single `O_APPEND` write of under 4 KiB to prevent partial-line interleaving from concurrent hook processes.

```ts
// Entry point: poltergeist-hook <TRIGGER>
// 1. Read all stdin to a string (buffer, do not stream).
// 2. Call parse(raw, { logPrompt: promptLoggingEnabled() }) → NormalisedEvent.
// 3. Append JSON.stringify(event) + "\n" to .poltergeist/events.jsonl via O_APPEND write.
// 4. On any error at any step: append error line to .poltergeist/collector-errors.log, exit 0.
// 5. Never exit non-zero.
//
// promptLoggingEnabled(): reads POLTERGEIST_LOG_PROMPTS env var; false by default.
// p95 wall-clock time from stdin close to process exit: target < 50 ms, requirement < 100 ms.
```

The collector maintains a per-process line counter starting at 0. `seq` is computed as `ts * 10000 + lineCounter` before writing. Because each hook invocation is a separate process, the counter resets to 0 each call; `ts` millisecond precision combined with the counter ensures ordering within a single millisecond is preserved across concurrent appends to the same file.

### packages/ward

The ward package contains both the pure matching functions and the `poltergeist-ward <ward-id>` CLI entry point.

```ts
// Normalise a path to repo-relative POSIX segments. Returns null if path resolves above root.
export function normalisePath(raw: string, cwd: string, repoRoot: string): string[] | null

// Segment-level prefix matching (not string prefix).
// wardDir: normalised repo-relative POSIX path of the ward directory.
// filePath: candidate path to test.
// Returns true iff wardDir's segments equal the first len(wardDir) segments of filePath.
// Returns false if filePath normalises to above repo root.
export function matchesWard(wardDir: string, filePath: string, repoRoot: string): boolean

// Shell command ward matching (92-case gate).
// Implements full shell word splitting with quote handling, escapes, redirects, pipes, and command substitution.
// Splits command by shell word boundaries, normalises each token, checks matchesWard.
// Returns true iff any token matches any ward directory.
export function matchesBashWard(wardDirs: string[], command: string, repoRoot: string): boolean

// Entry point: poltergeist-ward <ward-id>
// 1. Read stdin → PreToolUse hook JSON.
// 2. Load .poltergeist/wards.json.
// 3. For write tools (fs_write, fs_append, str_replace, delete_file): evaluate tool_input.path.
// 4. For execute_bash: evaluate tool_input.command via matchesBashWard.
// 5. On block: log ward_block NormalisedEvent, write one-line reason to stderr, exit 2.
// 6. Check  for one-time approval; consume pass if valid and not expired.
// 7. On allow: log ward_allow NormalisedEvent, exit 0.
// 8. **Fail-closed on errors**: On internal error (cannot read wards.json, parse failure, missing ward package), exit 2 (block) with clear error message. This prevents agents from exploiting configuration errors to bypass wards.
```

**Self-protection**: The ward always blocks writes to , , and  regardless of user-defined wards. These paths are hard-coded in the ward CLI.

**Self-protection**: The ward always blocks writes to `.poltergeist/`, `.kiro/hooks/`, and `node_modules/@poltergeist/` regardless of user-defined wards. These paths are hard-coded in the ward CLI.

**Stderr reason format on block:**
```
Blocked by ward '<name>': <action> under <path> is not allowed. Ask the user.
```

**Path normalisation rules:**
1. Convert to POSIX separators.
2. Make repo-relative if absolute (strip `repoRoot` prefix).
3. Resolve `.` and `..` segments.
4. Strip trailing slash.
5. Split on `/`.
6. If resolution produces segments that escape repo root (more `..` pops than directories), return `null` → treated as outside every ward → allow.

### packages/compiler

The compiler is a pure function with no I/O. It converts a ward definition into a Kiro hook file.

```ts
export interface Ward {
  id: string
  name: string
  paths: string[]  // repo-relative POSIX directory paths
}

export interface HookFile {
  version: "v1"
  hooks: Array<{
    name: string
    trigger: string
    matcher: string
    action: { type: "command"; command: string }
  }>
}

// Produces a HookFile with one hook entry for the ward.
// trigger: "PreToolUse"
// matcher: "^(fs_write|fs_append|str_replace|delete_file|execute_bash)$"
// command: "poltergeist-ward <ward.id>"
export function compileWard(ward: Ward): HookFile

// Produces a single HookFile combining all wards, one hook entry per ward.
// The resulting file registers one PreToolUse hook per ward.
export function compileAllWards(wards: Ward[]): HookFile
```

**Design rationale (updated 2026-12-04):** Kiro loads hook files only at session start, so per-ward hooks cannot be hot-reloaded. The shipped implementation uses a stable `--all` hook that wraps the ward CLI with an exit-code check: if the ward package is missing or the hook script fails, the wrapper exits 2 (block). The ward CLI reads `wards.json` on every invocation, so wards can be added/removed without restarting Kiro. The combined hook file from `compileAllWards` is written to `.kiro/hooks/poltergeist-wards.json` by `poltergeist init` and regenerated by `POST /api/wards`.

### packages/reducer

The reducer is a pure functional layer with no I/O. All state derivation happens here.

```ts
export interface RoomState {
  path: string            // top-level repo-relative folder
  fileCount: number
  writes: WriteRecord[]
  reads: ReadRecord[]
  hasFailedShell: boolean
}

export interface GhostState {
  id: string              // agent.id ?? agent.name ?? "main"
  name: string
  kind: "main" | "subagent" | "unknown"
  colour: string          // assigned deterministically by hashing id
  currentRoom: string | null
  active: boolean
}

export interface BlockRecord {
  ts: number
  wardName: string
  path: string
  agentId: string
  detail: string
}

export interface CandleRecord {
  ts: number
  taskId: string
  lit: boolean
}

export interface HouseState {
  rooms: Map<string, RoomState>   // key = top-level folder name
  ghosts: Map<string, GhostState> // key = agent.id ?? agent.name ?? "main"
  blocks: BlockRecord[]
  candles: CandleRecord[]
  lastSeq: number
}

export const initialState: HouseState

// Pure state transition. Returns a new HouseState without mutating the input.
// Unknown event kinds are ignored without throwing.
export function step(state: HouseState, event: NormalisedEvent): HouseState

// fold(step, state, events)
export function reduceFrom(state: HouseState, events: NormalisedEvent[]): HouseState

// Convenience: sort by (ts, seq), filter ts ≤ t, then reduceFrom(initialState, filtered).
export function reduce(events: NormalisedEvent[], t: number): HouseState

// Merge hook events and ACP events into one attributed event list.
// ACP events enrich agent attribution on matching hook events (same session, overlapping paths,
// same tool, within 2000 ms). Unmatched ACP tool events are appended with source: "acp".
// Correctness property: at most one output event per distinct tool call.
export function merge(hookEvents: NormalisedEvent[], acpEvents: NormalisedEvent[]): NormalisedEvent[]
```

**step() rules per event kind:**
- `session_start`: add or activate ghost for `agent`.
- `tool_pre` / `tool_post` with `op: "read"`: update ghost `currentRoom`; append `ReadRecord` to room.
- `tool_post` with `op: "write"` and `ok: true`: append `WriteRecord` to room for each path.
- `tool_post` with `op: "shell"` and `ok: false`: set `room.hasFailedShell = true` for affected room.
- `task_pre`: add `CandleRecord` with `lit: false`.
- `task_post`: set matching candle `lit: true`.
- `ward_block`: append `BlockRecord`.
- `file_delete`: mark file as deleted in room (tombstone flag on `WriteRecord`).
- `subagent_stop`: set ghost `active: false`.
- `stop` / `session_end`: set all ghosts in session `active: false`.
- unknown kinds: return state unchanged.

**merge() algorithm:**
1. Build an index of hook `tool_post` events keyed by `(session, tool, paths[0])`.
2. For each ACP event that carries `agentSubtaskId` and matches a hook event within 2000 ms: copy `agent.id = agentSubtaskId` onto the hook event and discard the ACP event (not appended).
3. Append unmatched ACP events with `source: "acp"`.
4. Sort output by `(ts, seq)`.

### packages/cli

```ts
// poltergeist init
// - Create .poltergeist/ if absent.
// - Write .kiro/hooks/poltergeist-collector.json (one hook per supported trigger, command: poltergeist-hook <TRIGGER>).
// - Write .kiro/hooks/poltergeist-wards.json via compileAllWards(currentWards).
// - Add ".poltergeist/" to .gitignore if not already present.
// - Never overwrite .poltergeist/events.jsonl.
// - Idempotent: multiple runs produce identical end state.
// - Never adds .kiro/ to .gitignore.

// poltergeist run -- <kiro-cli args>
// - Spawn kiro-cli with provided args + "--output-format stream-json".
// - Tee ACP stream to .poltergeist/acp/<session-id>.jsonl.
// - Stream stdout/stderr to parent process.

// poltergeist watch
// - Start the HTTP + WebSocket server (see Watch Server API section).
// - Tail .poltergeist/events.jsonl, broadcasting each new line over WebSocket.

// poltergeist export <session>
// - Read .poltergeist/events.jsonl, filter to session.
// - If session not found: print error, exit non-zero.
// - Write <session>.jsonl with all matching NormalisedEvents.
```

### packages/medium-mcp

```ts
// stdio MCP server using @modelcontextprotocol/sdk.
// Reads .poltergeist/events.jsonl on each tool call (no in-memory caching required for v1).
// All responses contain only paths, tool names, timestamps, agent identities, and decision outcomes.
// File contents are never returned.

// who_touched(path: string) → NormalisedEvent[]
//   Returns all events where op is "write" or "read" and paths includes path.

// session_summary(session_id: string) → { agents, fileCounts, blockCount }
//   Returns agent identities, file counts by op type, and ward block count.

// list_blocks(session_id?: string) → NormalisedEvent[]
//   Returns all ward_block events, optionally filtered to session_id.

// list_wards() → Ward[]
//   Reads and returns .poltergeist/wards.json.

// add_ward(name: string, paths: string[]) → Ward[]
//   Appends new ward to .poltergeist/wards.json with a generated UUID id.
//   Regenerates .kiro/hooks/poltergeist-wards.json via compileAllWards.
//   Returns updated ward list.
```

---

## Data Models

### NormalisedEvent (packages/schema)

Defined in full in the Components section. Key invariants:
- `v` is always `1`.
- `paths` is always present (may be empty array).
- `seq` is always a non-negative integer.
- `detail` is always ≤ 300 characters if present.
- `source` distinguishes hook events (from `poltergeist-hook`) from ACP events (from `poltergeist run`).

### .poltergeist/events.jsonl

One NormalisedEvent JSON object per line, UTF-8, LF line endings. Each line is written with a single `O_APPEND` write of under 4 KiB to prevent partial-line interleaving from concurrent collector processes. Privacy fields dropped before writing:
- `fs_write.text` → omitted
- `str_replace.oldStr`, `str_replace.newStr` → omitted
- `fs_append.text` → omitted
- `PostToolUse.tool_response` body → omitted (or replaced with `{ chars: N }`)
- `UserPromptSubmit.prompt` → omitted unless `POLTERGEIST_LOG_PROMPTS=1`

### .poltergeist/acp/\<session\>.jsonl

Raw ACP stream lines from `kiro-cli --output-format stream-json`, one JSON object per line. Format observed in the hook spike: `{ type: "sessionUpdate", data: { sessionId, update: { sessionUpdate, toolCallId, ... _meta: { kiro: { agentSubtaskId? } } } } }`. Used by `merge()` for attribution enrichment only; not read by the reducer directly.

### .poltergeist/wards.json

```json
{
  "version": 1,
  "wards": [
    {
      "id": "ward-abc123",
      "name": "Protect infra",
      "paths": ["infra/", ".kiro/"]
    }
  ]
}
```

Ward `id` is a UUID generated at creation time. Ward `paths` are stored as repo-relative POSIX paths with trailing slash (directory indicator); the ward evaluator normalises them before comparison.

### Replay manifest (apps/viewer/public/replays/manifest.json)

```json
{
  "replays": [
    {
      "file": "sess_91ed4c8f.jsonl",
      "session": "sess_91ed4c8f-d91d-46e2-a7e3-6fbe38b1e375",
      "date": "2026-12-02",
      "description": "Poltergeist build session — ward blocks infra/ write, sub-agent reads readme.txt"
    }
  ]
}
```

Every bundled replay must correspond to a real recorded Kiro session. The manifest records session identifier and date as provenance.

### .kiro/hooks/poltergeist-wards.json

Produced by `compileAllWards`. Example for a single ward:

```json
{
  "version": "v1",
  "hooks": [
    {
      "name": "ward-abc123",
      "trigger": "PreToolUse",
      "matcher": "^(fs_write|fs_append|str_replace|delete_file|execute_bash)$",
      "action": {
        "type": "command",
        "command": "poltergeist-ward ward-abc123"
      }
    }
  ]
}
```

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Normaliser totality

*For any* value passed to `parse()` — including non-JSON strings, `null`, arrays, nested objects, and deeply nested structures — the function SHALL return a `NormalisedEvent` with all required fields present at the correct types, and SHALL NOT throw an exception.

**Validates: Requirements 2.1, 2.4**

### Property 2: Unknown kind on unrecognised input

*For any* JSON object whose `hook_event_name` field is not in the set of known kind strings, `parse()` SHALL return a `NormalisedEvent` with `kind` set to `"unknown"`.

**Validates: Requirements 2.2**

### Property 3: Sub-agent bracket attribution

*For any* ordered event sequence containing a `tool_pre` for `invoke_sub_agent` followed (at any depth) by a matching `subagent_stop`, `attribute()` SHALL set `agent.kind = "subagent"` on every event between those brackets, and SHALL propagate `agent.name` and `agent.id` from the `subagent_stop` event to all events in the bracket.

**Validates: Requirements 5.2, 5.5**

### Property 4: Ward segment-level path matching

*For any* combination of a warded directory path D and a candidate file path P, `matchesWard(D, P, root)` SHALL return `true` if and only if D's normalised POSIX segments are equal to the first `len(D)` segments of P's normalised POSIX segments, and SHALL return `false` for any path P that resolves above the repository root.

**Validates: Requirements 7.1, 7.4**

### Property 5: Ward execute_bash command matching

*For any* combination of a set of warded directory paths and a shell command string, `matchesBashWard(wardDirs, command, root)` SHALL return `true` if and only if at least one shell word-split token from `command`, when normalised, satisfies segment-level prefix matching against at least one warded directory.

**Validates: Requirements 8.2, 8.3**

### Property 6: Ward compiler round-trip equivalence

*For any* set of ward definitions, the block/allow decision produced by `matchesWard` applied directly to the ward paths SHALL equal the block/allow decision produced by: compiling those wards to a `HookFile` via `compileAllWards`, extracting the ward id, and evaluating the same path against `poltergeist-ward <id>` using that id's entry in `wards.json`.

**Validates: Requirements 9.4**

### Property 7: Reducer chunking invariance

*For any* ordered event array `events` and any split index `k` in `[0, events.length]`, `reduceFrom(reduceFrom(initialState, events.slice(0, k)), events.slice(k))` SHALL equal `reduceFrom(initialState, events)` when both inputs are sorted by `(ts, seq)` before any split.

**Validates: Requirements 10.3**

### Property 8: Merge no-duplicates

*For any* pair of hook event arrays and ACP event arrays, `merge(hookEvents, acpEvents)` SHALL produce at most one output event per distinct tool call (identified by `session` + `tool` + `paths[0]` within a 2-second window).

**Validates: Requirements 12.6**

---

## Error Handling

### Collector errors

The collector catches all exceptions and writes a timestamped entry to `.poltergeist/collector-errors.log`, then exits 0. The format is: `<ISO timestamp> <trigger> <error message>\n`. This ensures a failed normalisation or file write never blocks a Kiro tool call.

If `.poltergeist/` does not exist and cannot be created, the error is written to stderr (the only allowed fallback that does not require the directory) and the process exits 0.

### Ward errors

If the ward cannot read `.poltergeist/wards.json` (file missing, permission denied, parse error), it exits 0 (allow) and logs the error to `.poltergeist/collector-errors.log`. A configuration error must never silently stop the agent. The error log message includes the ward id and the nature of the failure.

### Viewer asset loading errors

If a GLB asset fails to load (404 or parse error), the viewer substitutes a primitive geometry fallback (see Viewer Scene Graph section). The fallback is visually distinguishable from the GLB version: flat-shaded, no textures, with a distinct colour per asset category (blue for furniture fallback, grey for ghost fallback, brown for floor fallback). The error is logged to the browser console but does not interrupt replay playback.

### CLI errors

`poltergeist run`: if `kiro-cli` is not found, prints an actionable message (`kiro-cli not found on PATH — install Kiro CLI first`) and exits 1.

`poltergeist export`: if the requested session does not exist in `events.jsonl`, prints `Session <id> not found in .poltergeist/events.jsonl` and exits 1.

`poltergeist watch`: if the HTTP port is in use, increments the port and retries up to 3 times before exiting with a message.

### MCP server errors

Tool errors are returned as MCP error responses with a code and human-readable message. File read errors (events.jsonl unreadable) return an empty result rather than crashing the server process.

---

## Viewer Scene Graph and Asset Loading

**Note (2026-12-04)**: The shipped viewer uses an isometric SVG renderer (not Three.js). The Three.js implementation was removed to reduce bundle size. The scene structure below documents the original design; the SVG renderer implements the same visual mappings with 2D projections.

### Scene structure (Three.js, historical)

```
THREE.Scene
├── ambientLight (intensity 0.12, white)
├── directionalLight (moonlight: blue-white #b0c8ff, intensity 0.9, low angle)
├── THREE.FogExp2 (grey-blue #6a7a8a, density 0.035)
├── MansionFloor: THREE.Group
│   ├── RoomMesh[0..N]: THREE.Group  (one per top-level repo folder)
│   │   ├── floor: THREE.Mesh (PlaneGeometry or GLB floor tile)
│   │   ├── FurnitureCluster: THREE.Group (sub-folder objects)
│   │   ├── SaltCircle?: THREE.Mesh (RingGeometry, rendered if room is warded)
│   │   └── FileObjects: Map<filePath, THREE.Mesh>
│   ├── GreatHall: THREE.Group (fixed position, centre-right of floor plan)
│   │   └── CandleGroup: THREE.Group
│   └── Garden: THREE.Group (fixed position, outside mansion rectangle)
│       └── TombstoneGroup: THREE.Group
├── GhostGroup: THREE.Group
│   └── Ghost[0..N]: THREE.Group
│       ├── ghostMesh: THREE.Mesh (GLB or ConeGeometry fallback)
│       └── nameLabel: CSS2DObject
└── EffectComposer
    ├── RenderPass
    └── UnrealBloomPass (threshold 0.8, strength 0.4, radius 0.5)
```

**Security**: The viewer escapes all user-controlled strings (paths, session IDs, ward names, descriptions) before inserting into DOM. The watch server and Firebase hosting config include a Content-Security-Policy header.

**Room layout:** Rooms are arranged using a squarified treemap algorithm on the mansion floor rectangle. Room area is proportional to file count. The treemap is computed once at viewer load from the event log's observed paths and is not updated during replay (layout is stable).

**Ghost colour assignment:** Ghost colours are assigned by hashing the ghost id (`agent.id ?? agent.name ?? "main"`) to a hue using a golden ratio hash, then converting to HSL with fixed saturation (70%) and lightness (60%). Red (hue 0° ± 20°) and pure white are excluded from the palette — red is reserved for block sparks.

### Asset loading strategy

GLB assets are loaded from `apps/viewer/public/assets/kenney/` using `THREE.GLTFLoader`. The viewer reads `apps/viewer/public/assets/kenney/manifest.json` at startup. Any GLB not listed in the manifest falls through to primitive fallback immediately (no failed fetch).

**Primitive fallbacks:**
- Furniture: `THREE.BoxGeometry(0.4, 0.4, 0.4)`, `MeshLambertMaterial({ color: 0x4488aa, flatShading: true })`
- Ghost: `THREE.ConeGeometry(0.3, 0.8, 8)`, `MeshLambertMaterial({ color: assigned ghost colour, flatShading: true })`
- Floor tile: `THREE.PlaneGeometry(1, 1)`, `MeshLambertMaterial({ color: 0x3a2a1a, flatShading: true })`
- Tombstone: `THREE.BoxGeometry(0.3, 0.6, 0.1)`, `MeshLambertMaterial({ color: 0x888888, flatShading: true })`

If the manifest itself fails to load, the viewer falls back to all-primitive mode and logs a console warning.

### Event-to-visual mappings (driven by HouseState deltas during replay)

| NormalisedEvent kind / op | Visual effect |
|---|---|
| `tool_pre` / `tool_post`, `op: "read"` | Faint glow trail (additive SpriteMaterial, 0.3 opacity, fades over 2 s) from ghost to target room |
| `tool_post`, `op: "write"`, `ok: true` | Green ectoplasm (`MeshLambertMaterial` tint, `color: 0x44ff88`) applied to file object; click → event list panel |
| `execute_bash`, `ok: false` | Rattle animation on furniture in affected room (sinusoidal position offset, 0.5 s duration) |
| `task_pre` | Candle placed in great hall (unlit material) |
| `task_post` | Candle illuminated (emissive material `0xffcc44`) |
| `ward_block` | Red sparks particle burst at salt circle on blocked room + caption: `"Blocked: <tool> → <path> (ward: <name>)"` |
| `ward_allow` | No visual (logged in text panel only) |
| `file_delete` | File object replaced by tombstone in garden |
| `subagent_stop` | Ghost mesh fades out over 1 s |
| `session_start` | Ghost mesh fades in over 1 s |

### Accessibility

The text event log panel (a `<div role="log" aria-live="polite">`) mirrors every visual event as a text entry. The panel is keyboard-navigable with arrow keys and is the primary view at viewport widths ≤ 360 px (the Three.js canvas is hidden via CSS media query).

`prefers-reduced-motion`: animated ghosts become static position markers (no position tweening); camera motion is disabled; all rattle and fade animations are replaced with instant state changes.

The timeline scrubber is a `<input type="range">` element, fully keyboard-operable (tab, arrow keys, Home, End). Play/pause is a `<button>` activated by Space.

No visual flashing above 3 Hz. No audio events in v1.

---

## Watch Server API

The `poltergeist watch` command starts an HTTP + WebSocket server on `localhost:7777` (configurable via `--port`).

| Endpoint | Method | Description |
|---|---|---|
| `/` | GET | Serves viewer `index.html` |
| `/assets/*` | GET | Serves Vite-built static assets |
| `/api/events` | GET | Returns all current events from `events.jsonl` as NDJSON (`Content-Type: application/x-ndjson`) |
| `/ws` | WebSocket | Tail-follows `events.jsonl`; broadcasts each new line as a text message containing one JSON-encoded NormalisedEvent |
| `/api/wards` | POST | Body: `{ name: string, paths: string[] }`; appends new ward to `.poltergeist/wards.json`; regenerates `.kiro/hooks/poltergeist-wards.json`; returns `{ wards: Ward[] }` |

**WebSocket reconnection:** The viewer retries with exponential backoff (1 s, 2 s, 4 s, 8 s, cap 30 s). On reconnect, the viewer requests all events since its last received `seq` via `/api/events?after=<seq>` before resuming the WebSocket, ensuring no data loss.

---

## Power Layout

```
power/
  plugin.json        — Kiro power manifest (name, version, description)
  mcp.json           — registers packages/medium-mcp as a stdio MCP server
  dev.kiro/
    steering/
      poltergeist.md — "Before editing a file under a warded path, call list_wards()
                        to check for active wards. If a ward covers the target path,
                        ask the user before proceeding."
  skills/
    init.md          — skill: run `npx poltergeist init` in the workspace root
```

No hook files ship in `power/`. Hooks are installed per-workspace by `poltergeist init`. This is consistent with the verified Kiro constraint that powers cannot ship hooks.

---

## Exorcist Agent

File: `.kiro/agents/exorcist.md`

The Exorcist is a Kiro custom agent. Its system prompt instructs it to:

1. Accept a `session_id` argument from the user.
2. Call `list_blocks(session_id)` via the Medium MCP to retrieve all `ward_block` events for the session.
3. For each blocked path, call `who_touched(path)` to find all `write` events on that path with `ts` after the block `ts`.
4. Present findings as a structured table: `path | agent | timestamp | reason_for_flagging`.
5. For each flagged file, propose a specific revert action: either a targeted `str_replace` to restore the last known pre-block content, or a `git checkout HEAD -- <path>` command if git history is available.
6. Apply no change without explicit user confirmation (`"yes, revert <path>"`). The agent waits for per-file confirmation before acting on each file.
7. After all reversions are confirmed and applied, call `session_summary(session_id)` and report the final state.

The Exorcist does not write to `.poltergeist/` or modify `wards.json`.

---

## Testing Strategy

All packages use **vitest** as the test runner and **fast-check** for property-based tests. Each property-based test runs a minimum of 100 iterations.

### Property-based tests (correctness properties)

| Property | Package | fast-check generator |
|---|---|---|
| Normaliser totality (Props 1, 2) | `packages/schema` | `fc.anything()` for any value; `fc.record({ hook_event_name: fc.string().filter(s => !knownKinds.has(s)) })` for unknown-kind check |
| Sub-agent bracket attribution (Prop 3) | `packages/schema` | `fc.array(eventArb)` with bracket-insertion helper |
| Ward segment matching (Prop 4) | `packages/ward` | `fc.array(fc.string({ minLength: 1 }))` for D segments and P segments; include `".."` in alphabet |
| Ward bash matching (Prop 5) | `packages/ward` | `fc.array(wardDirArb)` × `fc.string()` command |
| Compiler round-trip (Prop 6) | `packages/compiler` | `fc.array(wardArb, { minLength: 1 })` × `toolCallArb` |
| Reducer chunking invariance (Prop 7) | `packages/reducer` | `fc.array(eventArb)` × `fc.nat({ max: events.length })` split point |
| Merge no-duplicates (Prop 8) | `packages/reducer` | `fc.array(hookEventArb)` × `fc.array(acpEventArb)` |

Tag format for each property test (in a comment above the test): `Feature: poltergeist, Property <N>: <property_text>`

### Unit test fixtures

The files in `docs/poltergeist/evidence/2026-12-02_hook_spike/` serve as fixture inputs for parser and collector tests:
- `events.jsonl`: 22 real hook events covering `UserPromptSubmit`, `SessionStart`, `PreToolUse` (read, write, shell, subagent), `PostToolUse`, `PostFileCreate`, `PostFileSave`, `SubagentStop`, `Stop`.
- `acp_stream_excerpt.jsonl`: real ACP stream events covering `tool_call`, `tool_call_update`, `agent_message_chunk`, `runFinished`, including a blocked `fs_write` and a sub-agent `read_file`.

Each fixture line tests one known event kind: parse the line, assert `kind` and `op` are correct, assert required fields are present.

### Integration tests

**Collector integration:**
- Spawn `poltergeist-hook PreToolUse` as a child process with a fixture JSON payload on stdin.
- Assert exit code is 0.
- Assert `.poltergeist/events.jsonl` contains exactly one new line.
- Parse the new line; assert it is a valid `NormalisedEvent`.
- Repeat with malformed JSON input; assert exit code is still 0 and `collector-errors.log` received an entry.

**Ward integration:**
- Spawn `poltergeist-ward <id>` with a `PreToolUse` payload for a path inside a warded directory.
- Assert exit code is 2.
- Assert stderr matches the reason format.
- Repeat with a path outside the ward; assert exit code is 0.
- Repeat with a corrupted `wards.json`; assert exit code is 0 (error → allow).

**CLI init idempotence:**
- Run `poltergeist init` twice on a temp directory.
- Assert the directory contents after two runs equal the contents after one run.
- Assert `.poltergeist/events.jsonl` is not overwritten if it exists.

### Viewer tests

- Example-based unit tests for each event-to-visual mapping in `apps/viewer/src/replay.ts`: for each event kind, call the replay handler with a mock Three.js scene, assert the correct scene objects are created or modified.
- Snapshot tests for the treemap layout algorithm: given a known file-count map, assert the produced room rectangles match a stored snapshot.
- No property-based tests for viewer rendering (UI rendering is not appropriate for PBT).

---

## Build-time Hooks for Poltergeist Itself

### Bootstrap logger (existing)

`.kiro/hooks/poltergeist-bootstrap.json` — the existing hook registered in this repo. `tools/bootstrap-logger/log.py` is the Python implementation. Every Kiro session that builds Poltergeist is recorded from hour 1; this log becomes the demo replay. The TypeScript collector (`packages/collector`) replaces this hook in a later task.

### PostFileSave test hook

File: `.kiro/hooks/poltergeist-tests.json`

```json
{
  "version": "v1",
  "hooks": [
    {
      "name": "run-tests-on-save",
      "trigger": "PostFileSave",
      "matcher": "packages/(schema|reducer|compiler)/.*\\.ts$",
      "action": {
        "type": "command",
        "command": "cd $(dirname $0)/.. && npx vitest --run"
      }
    }
  ]
}
```

Runs vitest in single-pass mode (not watch mode) on save of any TypeScript file in the three pure-function packages.

### Build-time ward

File: `.kiro/hooks/poltergeist-build-ward.json`

Ward definition in `.poltergeist/wards.json` (id: `build-ward`, name: `Protect spec and power manifest`, paths: `[".kiro/", "power/plugin.json"]`).

This ward blocks accidental overwrites of spec files and the power manifest during the Kiro build sessions. It also ensures the dogfooding demo replay contains a real ward block event when Kiro attempts to modify a spec file and is stopped.

---

## Release Phase Design Extensions

### Live WebSocket Client (Requirement 22)

The viewer connects to the watch server's `/ws` endpoint for real-time event streaming. The WebSocket connection implements security validation and reliability guarantees.

**Connection security:**
- Server validates `Origin` header against `localhost` or the configured host (reject cross-origin connections from untrusted origins).
- Optional token validation via URL parameter (`/ws?token=<uuid>`) when `--auth-token` flag is passed to `poltergeist watch`.
- Server sends `CloseFrame` with code 4403 (custom) for failed validation; client displays "Connection refused — check server configuration".

**Reconnection strategy:**
- On disconnect (network failure, server restart, or intentional close), the viewer retries with exponential backoff: 1 s, 2 s, 4 s, 8 s, capped at 30 s.
- Backoff resets to 1 s on successful connection.
- On reconnect, the viewer requests all events since its last received `seq` via `GET /api/events?after=<seq>` before resuming the WebSocket, ensuring no data loss during the disconnected interval.
- UI indicator: a ghost icon in the top-right corner shows connection state (solid = connected, pulsing = reconnecting, red = failed after 3 retries).

**Real-time animation:**
- Each incoming WebSocket message is parsed as a `NormalisedEvent`, appended to the viewer's event buffer, and immediately passed to the reducer to update `HouseState`.
- The replay timeline auto-advances to `now()` when in live mode (scrubber locked to right edge).
- Event-to-visual mappings from the existing design apply immediately: ghost movement tweens start on `tool_pre`, ectoplasm appears on `tool_post`, ward blocks trigger red spark bursts.
- If `prefers-reduced-motion` is set, skip all tweens and apply state changes instantly.

**Mode switching:**
- The viewer detects live mode when the WebSocket connects successfully and the replay source is `ws://` (not a bundled `.jsonl` file).
- In live mode, the scrubber is disabled (CSS `pointer-events: none`), the play/pause button is hidden, and the timeline label reads "Live — <session-id>".
- User can switch to replay mode by disconnecting the WebSocket via a "Pause Live" button, which closes the connection and enables the scrubber.

---

### Drag-to-Draw Ward Interaction (Requirement 22)

The viewer supports interactive ward creation by dragging across the mansion floor to select rooms. This feature is available in both live mode (with server write-back) and hosted replay mode (with download fallback).

**Drag interaction:**
- Mouse down on any room floor mesh enters "ward drawing mode": the cursor changes to a crosshair, and a translucent salt circle outline appears at the mouse position.
- As the user drags, the outline expands to encompass all rooms whose bounding boxes intersect the drag rectangle (computed in world space from start and current mouse position).
- On mouse up, a ward creation dialog appears: a modal overlay with a text input for ward name (autofocused, label: "Ward name") and two buttons: "Create" (default action) and "Cancel" (Escape key).
- Validation: ward name must be non-empty and ≤ 64 characters. Invalid input highlights the text field red with an ARIA error message.

**Keyboard alternative:**
- Press `w` key to enter ward drawing mode without dragging.
- Arrow keys move the selection focus to adjacent rooms (up/down/left/right based on treemap layout).
- Space bar toggles the currently focused room in/out of the selection set.
- Enter key opens the ward creation dialog with the current selection.
- Escape key exits ward drawing mode without creating a ward.
- Rooms in the selection set are highlighted with a dashed salt circle outline while in ward drawing mode.

**Live mode path (server write-back):**
- On "Create" button click, the viewer sends `POST /api/wards` with body `{ name: wardName, paths: selectedRoomPaths }` where `selectedRoomPaths` is an array of repo-relative POSIX directory paths (e.g., `["apps/", "packages/schema/"]`).
- Request includes `Content-Type: application/json`.
- On 200 response, the server returns `{ wards: Ward[] }` (updated ward list).
- The viewer immediately renders a solid salt circle around each selected room and updates the ward list in the sidebar panel.
- The server has regenerated `.kiro/hooks/poltergeist-wards.json` via `compileAllWards`; the new ward is active for all subsequent Kiro sessions.

**Hosted replay mode fallback (download artifact):**
- If the viewer is in replay mode (no WebSocket) or the POST request fails with 404 (server does not support write-back), the viewer enters "download artifact mode".
- On "Create" button click, the viewer generates two files in-browser using `Blob` and `URL.createObjectURL`:
  - `wards.json`: the existing wards array with the new ward appended (UUID generated via `crypto.randomUUID()`).
  - `poltergeist-wards.json`: produced by calling `compileAllWards` (the compiler package is bundled into the viewer for this scenario).
- A download dialog appears with two links: "Download wards.json" and "Download poltergeist-wards.json".
- Below the links, a step-by-step instruction panel appears: "1. Download both files. 2. Place `wards.json` in `.poltergeist/wards.json`. 3. Place `poltergeist-wards.json` in `.kiro/hooks/poltergeist-wards.json`. 4. Restart Kiro session to activate ward."
- The dialog is closable via Escape key or a "Done" button.
- The viewer renders the salt circle locally (visual-only feedback) until the page reloads.

**Error handling:**
- Network error or 500 response on POST: ghost-voice message appears at the bottom of the viewport: "Ward creation failed — the mansion spirits are restless. Try again." (auto-dismiss after 5 s).
- Duplicate ward name: server returns 400 with `{ error: "Ward name already exists" }`; viewer displays inline error below the name input.
- Insufficient permissions (future): server returns 403; viewer displays ghost-voice message: "Forbidden — you lack permission to modify wards."

---

### Onboarding Overlay (Requirement 23)

A one-time introductory overlay explains the mansion metaphor when the viewer loads for the first time. The overlay is dismissible and respects accessibility constraints.

**Content:**
- Heading: "Welcome to the Haunted Mansion"
- Body text: "Ghosts are agents. Rooms are folders. Salt circles are wards — protective barriers that block writes. Ectoplasm marks are file writes. Tombstones in the garden mark deletions. Candles in the great hall track task progress."
- A Mermaid diagram (or static SVG) illustrating the metaphor: a simple floor plan with labeled icons for each concept.
- Two buttons: "Enter Mansion" (primary action, autofocused) and "Show Tips Again" (secondary, sets a flag to re-show on next load).

**Dismissal:**
- Clicking "Enter Mansion" or pressing Enter dismisses the overlay and sets `localStorage.getItem("poltergeist-onboarding-seen") = "1"`.
- Clicking outside the modal content (on the dark overlay background) also dismisses.
- Pressing Escape key dismisses.
- Clicking "Show Tips Again" dismisses the overlay but does NOT set the localStorage flag, so the overlay reappears on next page load.

**Focus trap:**
- While the overlay is active, keyboard focus is trapped within the modal: Tab cycles between "Enter Mansion" and "Show Tips Again" buttons.
- The first focusable element (the "Enter Mansion" button) receives focus when the overlay appears.
- After dismissal, focus returns to the first interactive element in the main viewer UI (the play/pause button or the scrubber).

**Accessibility:**
- The overlay container has `role="dialog"` and `aria-modal="true"`.
- The heading has `aria-labelledby` pointing to its `id`.
- The body text has `aria-describedby` pointing to its `id`.
- The overlay background has `aria-hidden="true"` to prevent screen reader navigation outside the modal while it is active.

**Local storage flag:**
- Key: `poltergeist-onboarding-seen`
- Value: `"1"` when the user has dismissed the overlay via "Enter Mansion" or Escape/outside-click.
- On subsequent page loads, if this flag is present, the overlay does not appear.
- The "Show Tips Again" button does NOT set this flag, so the overlay reappears on the next session.

**Visual design:**
- Dark semi-transparent overlay background (`rgba(0, 0, 0, 0.85)`).
- Modal content: rounded white card with drop shadow, centred in viewport, max-width 600 px.
- Gothic serif font for heading (consistent with mansion theme), sans-serif for body text (readability).
- Close button (X icon) in top-right corner of modal content, `aria-label="Close welcome message"`.

---

### Dynamic Legend (Requirement 23)

The legend panel adapts to the loaded replay's content, showing only the event types and visual symbols that actually appear in the current event log. This reduces cognitive load and avoids presenting irrelevant information.

**Content inspection:**
- On replay load (bundled `.jsonl` or WebSocket initial fetch), the viewer scans all `NormalisedEvent.kind` and `NormalisedEvent.op` values to build a set of observed event types.
- The legend is generated from this set: each observed event type maps to one legend entry.
- Legend entries are ordered by frequency (most common event type first).

**Entry format:**
- Each entry is a row with two columns: a visual sample and a text label.
- Visual sample: a miniature Three.js canvas (100×100 px) or a static SVG icon, depending on the event type. Examples:
  - `tool_post op:write` → green ectoplasm blob (small `THREE.Mesh` with `MeshLambertMaterial` tint `0x44ff88`).
  - `ward_block` → red spark burst (particle sprite).
  - `file_delete` → tombstone icon (grey rectangle).
  - `task_post` → lit candle (yellow emissive glow).
- Text label: human-readable event description, e.g., "File write (ectoplasm)", "Ward block (red sparks)", "Task complete (candle lit)".

**Keyboard navigation:**
- The legend panel is a `<nav role="navigation" aria-label="Event legend">` element.
- Each entry is a focusable `<div tabindex="0">` or `<button>` (if clickable for future filtering).
- Tab key cycles through legend entries.
- Focus outline clearly indicates the currently focused entry.

**ARIA labels:**
- Each entry has an `aria-label` describing the event type and visual, e.g., `aria-label="File write: green ectoplasm mark on file object"`.
- The panel heading "Legend" is announced by screen readers via `aria-labelledby` on the containing `<nav>`.

**Foyer naming:**
- The root folder (repo root, path `""` or `"."`) is rendered in the treemap with the label "Foyer".
- All other rooms use their directory name as the label (e.g., `"apps"`, `"packages"`).
- The foyer's salt circle (if warded) is visually distinct: a double-ring instead of single-ring (implemented as two nested `THREE.RingGeometry` meshes).

**Selective banner display:**
- Ward block event banners (red caption overlays) are displayed only for user-created wards, not for the build-time ward (`build-ward`) bundled with Poltergeist itself.
- User-created wards are identified by a `origin: "user"` flag in the `Ward` type (default: `"system"` for wards shipped in bundled replays).
- When `origin: "system"`, the `ward_block` event is logged in the text panel but does NOT trigger a visual banner.
- When `origin: "user"`, the full visual treatment applies: red sparks + caption + salt circle highlight pulse.

**Responsive design:**
- On viewport widths ≤ 600 px, the legend collapses to a dropdown menu (hamburger icon, opens an overlay panel).
- On viewport widths > 600 px, the legend is a fixed sidebar on the left edge of the viewport.
- `prefers-reduced-motion`: no animated expand/collapse transitions; legend panel appears/disappears instantly.
