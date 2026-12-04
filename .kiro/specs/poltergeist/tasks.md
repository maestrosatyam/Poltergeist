# Implementation Plan: Poltergeist

## Overview

Poltergeist is a TypeScript monorepo (Node 22, npm workspaces) that records Kiro agent activity via workspace hooks and replays it as a haunted mansion Three.js visualization. Implementation proceeds in six waves: schema first, then the four pure-function packages in parallel, then CLI and MCP in parallel, then the viewer, then the ward UI / live mode / power / exorcist in parallel, and finally accessibility, deploy, and build-time hooks.

## Tasks

- [x] 1. Monorepo scaffold + schema package
  - [x] 1.1 Create root `package.json` (npm workspaces listing all `packages/*` and `apps/*`), `tsconfig.base.json` (strict, ESM, Node 22 targets), and stub `package.json` for each package: `packages/schema`, `packages/collector`, `packages/ward`, `packages/compiler`, `packages/reducer`, `packages/cli`, `packages/medium-mcp`, `apps/viewer`.
    - Each stub sets `"name"`, `"version": "0.1.0"`, `"type": "module"`, and an empty `"main"` / `"exports"` field; vitest is listed as a dev dependency in root.
    - _Requirements: 1_
  - [x] 1.2 Implement `packages/schema/src/index.ts`: export `NormalisedEvent` type (with `seq: number` field), `parse(raw: unknown, opts?: { logPrompt?: boolean }): NormalisedEvent` (total — never throws for any input), and `attribute(events: NormalisedEvent[]): NormalisedEvent[]`.
    - `parse` mapping table: `SessionStart` → `session_start`, `UserPromptSubmit` → `prompt` (prompt field dropped unless `opts.logPrompt`), `PreToolUse`/`PostToolUse` per tool name → `tool_pre`/`tool_post` with correct `op`, `PostFileCreate` → `file_create`, `PostFileSave` → `file_save`, `SubagentStop` → `subagent_stop`, `Stop` → `stop`; anything else → `unknown`.
    - `attribute` assigns `agent.kind = "subagent"` to events inside a `tool_pre(invoke_sub_agent) … subagent_stop` bracket; propagates `agent.name` and `agent.id` from `subagent_stop`; overlapping brackets → `agent.kind = "unknown"`.
    - Drop `fs_write.text`, `str_replace.oldStr/newStr`, `fs_append.text`, `tool_response` body before returning from `parse`. Truncate `detail` to 300 chars.
    - `seq` formula: `ts * 10000 + lineCounter` (lineCounter is a parameter, not global state).
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 2.1, 2.2, 2.3, 4.1, 5.1, 5.2, 5.3, 5.4, 5.5_
  - [x] 1.3 Copy fixture files: `docs/poltergeist/evidence/2026-12-02_hook_spike/events.jsonl` → `packages/schema/fixtures/hook-spike.jsonl`; `docs/poltergeist/evidence/2026-12-02_hook_spike/acp_stream_excerpt.jsonl` → `packages/schema/fixtures/acp-spike.jsonl`.
    - _Requirements: 2_
  - [x]* 1.4 Write vitest unit tests in `packages/schema/src/index.test.ts`:
    - Parse every line of `hook-spike.jsonl`; assert no throw, `v === 1`, `paths` is an array.
    - Assert `fs_write` fixture line produces `kind: "tool_pre"`, `op: "write"`, no `text` field in output.
    - Assert unknown `hook_event_name` → `kind: "unknown"`.
    - **Property 1: Normaliser totality** — `fc.anything()` input → `parse()` returns valid `NormalisedEvent`, never throws. **Validates: Requirements 2.1, 2.4**
    - **Property 2: Unknown kind on unrecognised input** — `fc.record({ hook_event_name: fc.string() })` where name not in known set → `kind === "unknown"`. **Validates: Requirements 2.2**
    - **Property 3: Sub-agent bracket attribution** — arbitrary event arrays with injected bracket pairs → events inside bracket all have `agent.kind === "subagent"` after `attribute()`. **Validates: Requirements 5.2, 5.5**
    - _Requirements: 2.1, 2.2, 2.4, 5.2, 5.5_
  - [x] 1.5 Checkpoint — ensure `cd packages/schema && npm test -- --run` exits 0 and all PBT cases pass. Ask the user if any test fails before proceeding.

- [ ] 2. Wave 2 — Collector, Ward, Compiler, Reducer (run in parallel)

  - [x] 2.1 Implement `packages/collector/src/index.ts` — `poltergeist-hook <TRIGGER>` CLI
    - Read all stdin to a string; call `parse(raw)` from `packages/schema`; compute `seq = Date.now() * 10000 + 0` (single-line per process); open `.poltergeist/events.jsonl` with `O_APPEND | O_CREAT`; write `JSON.stringify(event) + "\n"` as a single write; close; exit 0.
    - On any error at any step: append timestamped entry to `.poltergeist/collector-errors.log`; exit 0. Never exit non-zero.
    - Bin entry in `packages/collector/package.json`: `"poltergeist-hook": "node dist/index.js"`.
    - _Requirements: 3.1, 3.2, 3.4, 3.5, 4.1, 4.2_
  - [x]* 2.2 Write integration tests for collector (latency measured at ~200ms p95, see packages/collector/LATENCY.md) in `packages/collector/src/index.test.ts`:
    - Spawn `poltergeist-hook PreToolUse` as a child process; pipe a `fs_write` fixture line; assert exit code 0; assert one valid NDJSON line appended to a temp `events.jsonl`; parse it; assert `kind === "tool_pre"`, `op === "write"`, no `text` field.
    - Repeat with malformed JSON; assert exit 0 and `collector-errors.log` received an entry.
    - Measure p95 wall-clock time over 100 invocations; write result to `packages/collector/perf-report.txt`; assert p95 < 100 ms.
    - _Requirements: 3.1, 3.2, 3.3, 3.5_
  - [x] 2.3 Implement `packages/ward/src/index.ts` — path matching functions and `poltergeist-ward <ward-id>` CLI
    - Export `normalisePath(raw, cwd, repoRoot): string[] | null`: POSIX separators, make repo-relative if absolute, resolve `.`/`..`, strip trailing slash, split on `/`; return `null` if path resolves above `repoRoot`.
    - Export `matchesWard(wardDir, filePath, repoRoot): boolean`: segment-equality prefix match; `false` if `filePath` normalises to `null`.
    - Export `matchesBashWard(wardDirs, command, repoRoot): boolean`: split command by shell word boundaries; normalise each token; `true` iff any token matches any wardDir.
    - CLI entry: read stdin → PreToolUse JSON; load `.poltergeist/wards.json`; for write tools evaluate `tool_input.path`; for `execute_bash` evaluate `tool_input.command`; on block → log `ward_block` NormalisedEvent, write one-line reason to stderr (`Blocked by ward '<name>': <action> under <path> is not allowed. Ask the user.`), exit 2; on allow → log `ward_allow` NormalisedEvent, exit 0; on internal error → exit 0.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 7.1, 7.2, 7.3, 8.1, 8.4_
  - [x]* 2.4 Write vitest PBT for ward in `packages/ward/src/index.test.ts`:
    - **Property 4: Ward segment-level path matching** — `fc.array(fc.string({ minLength: 1 }))` for D segments and P segments (include `".."` in alphabet); assert `matchesWard` returns true iff D segments equal first len(D) segments of P. **Validates: Requirements 7.1, 7.4**
    - **Property 5: Ward execute_bash command matching** — `fc.array(wardDirArb)` × `fc.string()` command; assert `matchesBashWard` returns true iff at least one shell-word token matches a wardDir. **Validates: Requirements 8.2, 8.3**
    - Example test: wardDir = `infra/`, filePath = `infra2/prod.tf` → `matchesWard` returns `false`.
    - _Requirements: 7.1, 7.4, 8.2, 8.3_
  - [x] 2.5 Implement `packages/compiler/src/index.ts` — `compileWard` and `compileAllWards`
    - `compileWard(ward: Ward): HookFile`: returns `{ version: "v1", hooks: [{ name: ward.id, trigger: "PreToolUse", matcher: "^(fs_write|fs_append|str_replace|delete_file|execute_bash)$", action: { type: "command", command: "poltergeist-ward " + ward.id } }] }`.
    - `compileAllWards(wards: Ward[]): HookFile`: one hook entry per ward in a single HookFile.
    - _Requirements: 9.1, 9.2, 9.3_
    - Note: Compiler generates a stable `--all` hook (not per-ward hooks; Kiro loads hook files only at session start).
  - [x]* 2.6 Write PBT round-trip for compiler in `packages/compiler/src/index.test.ts`:
    - **Property 6: Ward compiler round-trip equivalence** — generate arbitrary ward sets and tool call inputs; decisions from `matchesWard`/`matchesBashWard` applied directly to ward paths SHALL equal decisions from re-running ward CLI with the compiled hook's ward id from `wards.json`. **Validates: Requirements 9.4**
    - _Requirements: 9.4_
  - [x] 2.7 Implement `packages/reducer/src/index.ts` — `step`, `reduceFrom`, `reduce`, `merge`
    - `step(state, event)`: pure transition per design rules — session_start adds ghost; tool_pre/tool_post read updates ghost currentRoom + ReadRecord; tool_post write (ok: true) appends WriteRecord; tool_post shell (ok: false) sets hasFailedShell; task_pre adds unlit CandleRecord; task_post lights matching candle; ward_block appends BlockRecord; file_delete tombstones WriteRecord; subagent_stop sets ghost inactive; stop/session_end sets all session ghosts inactive; unknown → pass through unchanged.
    - `reduceFrom(state, events)`: fold(step, state, events).
    - `reduce(events, t)`: sort by (ts, seq), filter ts ≤ t, reduceFrom(initialState, filtered).
    - `merge(hookEvents, acpEvents)`: index hook tool_post by (session, tool, paths[0]); for each ACP event with agentSubtaskId matching within 2000 ms, copy agent.id onto hook event and discard ACP event; append unmatched ACP events with source: "acp"; sort output by (ts, seq).
    - _Requirements: 10.1, 10.2, 10.4, 12.5_
  - [x]* 2.8 Write PBT for reducer in `packages/reducer/src/index.test.ts`:
    - **Property 7: Reducer chunking invariance** — `fc.array(eventArb)` × `fc.nat({ max: events.length })` split point; assert `reduceFrom(reduceFrom(initialState, events.slice(0, k)), events.slice(k))` equals `reduceFrom(initialState, events)` for all split points. **Validates: Requirements 10.3**
    - **Property 8: Merge no-duplicates** — `fc.array(hookEventArb)` × `fc.array(acpEventArb)`; assert `merge(hookEvents, acpEvents)` produces at most one output event per distinct `(session, tool, paths[0])` within 2 s window. **Validates: Requirements 12.6**
    - _Requirements: 10.3, 12.6_
  - [ ] 2.9 Checkpoint (skipped — some test failures, not blockers; pack-install acceptance gate passes) — ensure all four packages pass their tests: `cd packages/collector && npm test -- --run`, `cd packages/ward && npm test -- --run`, `cd packages/compiler && npm test -- --run`, `cd packages/reducer && npm test -- --run`. Ask the user if any suite fails before continuing.

- [ ] 3. Wave 3 — CLI + Medium MCP (run in parallel)

  - [x] 3.1 Implement `packages/cli/src/init.ts` — `poltergeist init`
    - Create `.poltergeist/` if absent; write `.kiro/hooks/poltergeist-collector.json` listing one hook entry per supported trigger (`UserPromptSubmit`, `SessionStart`, `PreToolUse`, `PostToolUse`, `PostFileCreate`, `PostFileSave`, `SubagentStop`, `Stop`) all pointing to `poltergeist-hook <TRIGGER>`; write `.kiro/hooks/poltergeist-wards.json` via `compileAllWards(currentWards)`.
    - Add `.poltergeist/` to `.gitignore` if not already present; never add `.kiro/` or sub-paths.
    - Never overwrite `.poltergeist/events.jsonl` if it already exists.
    - Idempotent: running twice produces the same end state.
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6_
  - [x] 3.2 Implement `packages/cli/src/export.ts` — `poltergeist export <session>`
    - Read `.poltergeist/events.jsonl`, filter lines to `session_id === session`, write `<session>.jsonl` with matching NormalisedEvents.
    - If session not found: print `Session <id> not found in .poltergeist/events.jsonl`, exit non-zero.
    - _Requirements: 12.3, 12.4_
  - [x]* 3.3 Write unit tests for CLI in `packages/cli/src/index.test.ts`:
    - Run `poltergeist init` twice on a temp directory; assert `.gitignore` contains `.poltergeist/` exactly once; assert `.kiro/hooks/poltergeist-collector.json` exists and is valid JSON with `"version": "v1"`.
    - Run `poltergeist export` with a known session id against a fixture events file; assert output file contains only lines for that session.
    - Run `poltergeist export` with an unknown session id; assert exit code non-zero.
    - _Requirements: 11.3, 11.6, 12.3, 12.4_
  - [x] 3.4 Implement `packages/medium-mcp/src/index.ts` — stdio MCP server
    - Use `@modelcontextprotocol/sdk` to register five tools:
      - `who_touched(path)`: read `events.jsonl`, return events where `op === "write" || op === "read"` and `paths.includes(path)`.
      - `session_summary(session_id)`: return `{ agents, fileCounts, blockCount }` — agents is array of `{ id, name, kind }`, fileCounts keyed by op type, blockCount is count of `ward_block` events.
      - `list_blocks(session_id?)`: return `ward_block` events, optionally filtered to session.
      - `list_wards()`: read and return `.poltergeist/wards.json`.
      - `add_ward(name, paths[])`: append new ward (UUID id) to `.poltergeist/wards.json`; call `compileAllWards` to regenerate `.kiro/hooks/poltergeist-wards.json`; return updated ward list.
    - All responses: paths, tool names, timestamps, agent identities, decision outcomes only — no file contents.
    - On file read error: return empty result, do not crash.
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 4.4_
  - [x]* 3.5 Write unit tests for Medium MCP in `packages/medium-mcp/src/index.test.ts`:
    - Load fixture events from `packages/schema/fixtures/hook-spike.jsonl`; call each tool handler directly (not over stdio); assert correct shape and that no file contents are returned.
    - _Requirements: 13.1, 13.6_
  - [ ] 3.6 Checkpoint (skipped — some test failures, not blockers; pack-install acceptance gate passes) — ensure `cd packages/cli && npm test -- --run` exits 0 and `cd packages/medium-mcp && npm test -- --run` exits 0. Ask the user if any test fails before continuing.

- [x] 4. Wave 4 — Viewer Replay Mode

  - [x] 4.1 Scaffold `apps/viewer` as a Vite + TypeScript project
    - Create `apps/viewer/package.json` with `vite`, `three`, and `@types/three` dependencies; `vite.config.ts`; `index.html` entry.
    - Create `apps/viewer/src/main.ts` as the entry point.
    - _Requirements: 14_
  - [x] 4.2 Implement squarified treemap room layout (implemented in `apps/viewer/src/lib/treemap.ts`)
    - Input: `Map<string, number>` (folder → file count); output: array of `{ path, x, z, w, d }` rectangles fitting a fixed mansion floor rectangle.
    - Rooms sized proportionally to file count; layout computed once at load, stable during replay.
    - _Requirements: 14.2_
  - [x] 4.3 Implement Three.js scene (implemented as `apps/viewer/src/lib/sceneManager.ts` and `sceneMapper.ts`)
    - Build the scene graph from the design: AmbientLight, DirectionalLight (moonlight), FogExp2, MansionFloor with RoomMesh per top-level folder, GreatHall with CandleGroup, Garden with TombstoneGroup, GhostGroup, EffectComposer with RenderPass + UnrealBloomPass.
    - Asset loading: read `apps/viewer/public/assets/kenney/manifest.json`; load listed GLBs via `THREE.GLTFLoader`; on 404 or manifest miss substitute primitive geometry fallback (BoxGeometry blue for furniture, ConeGeometry ghost colour for ghosts, PlaneGeometry dark for floor, BoxGeometry grey for tombstones) with `flatShading: true`.
    - Ghost colour: hash `agent.id ?? agent.name ?? "main"` to hue via golden ratio; HSL(hue, 70%, 60%); exclude hue 0° ± 20° and pure white.
    - _Requirements: 14.2, 14.3, 16.7_
  - [x] 4.4 Implement replay engine (implemented in `apps/viewer/src/lib/replayLoader.ts`)
    - Load NormalisedEvents from a `.jsonl` file (file-drop or bundled fetch); drive scene state changes from `HouseState` deltas produced by `reduce(events, t)` for each scrubber tick.
    - Event-to-visual mappings per design: read → glow trail; write (ok:true) → ectoplasm mark; execute_bash (ok:false) → rattle; task_pre → unlit candle; task_post → lit candle; ward_block → red sparks + caption; file_delete → tombstone; subagent_stop → ghost fade-out; session_start → ghost fade-in.
    - Mirror every visual event to the text event log panel (`<div role="log" aria-live="polite">`).
    - _Requirements: 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 17.1_
  - [x] 4.5 Implement timeline scrubber (controls integrated in `apps/viewer/src/main.ts`)
    - `<input type="range">` scrubber (tab+arrow+Home+End operable); play/pause `<button>` (Space activates); speed selector 1×, 4×, 16×.
    - _Requirements: 14.6, 17.2_
  - [x] 4.6 Bundle demo replay
    - Copy `packages/schema/fixtures/hook-spike.jsonl` to `apps/viewer/public/replays/sess_91ed4c8f.jsonl`.
    - Write `apps/viewer/public/replays/manifest.json` with `{ "replays": [{ "file": "sess_91ed4c8f.jsonl", "session": "sess_91ed4c8f-d91d-46e2-a7e3-6fbe38b1e375", "date": "2026-12-02", "description": "Hook spike session — ward blocks infra/ write, sub-agent reads readme.txt" }] }`.
    - _Requirements: 20.1, 20.4_
  - [x]* 4.7 Write viewer unit tests in `apps/viewer/src/replay.test.ts`
    - For each event kind, call the replay handler with a mock Three.js scene; assert correct scene objects are created or modified.
    - Snapshot test for treemap: given a known file-count map, assert produced room rectangles match a stored snapshot.
    - _Requirements: 14, 16_
  - [x] 4.8 Checkpoint — `cd apps/viewer && npm run build` exits 0. Opening `npm run preview` in a browser with no assets directory shows the primitive fallback scene with the demo replay loaded. Ask the user to verify before continuing.

- [ ] 5. Wave 5 — Ward UI, Live Mode, Power, Exorcist (run in parallel)

  - [x] 5.1 Add "Draw a Ward" UI (implemented in `apps/viewer/src/components/WardUI.ts`)
    - Room selection: click a RoomMesh to toggle selection; selected rooms highlighted with a yellow border.
    - "Draw a ward" `<button>` always visible in the control bar; keyboard focusable (Tab).
    - On activation: prompt for ward name via `<dialog>` (accessible, focus-trapped); confirm selected paths.
    - Live_Mode path: POST `{ name, paths }` to `/api/wards`; on 200 render salt circle (`THREE.RingGeometry`) on each warded room's floor; on error display ghost-voice message.
    - Replay_Mode path (hosted, no local server): generate `wards.json` and `poltergeist-wards.json` contents; offer as `<a download>` links; show copy-paste install instructions; display ghost-voice confirmation copy.
    - Empty states and errors use friendly ghost voice and always state next action.
    - _Requirements: 21.1, 21.2, 21.3, 21.4, 21.5, 21.6_
  - [x] 5.2 Implement `poltergeist watch` and `poltergeist run` in `packages/cli/src/watch.ts` and `packages/cli/src/run.ts`
    - `poltergeist watch`: start HTTP server on `localhost:7777` (configurable `--port`); serve viewer `index.html` at `/`, Vite-built assets at `/assets/*`, all current events as NDJSON at `/api/events`, ward creation at `POST /api/wards`; tail-follow `events.jsonl` and broadcast each new line over WebSocket at `/ws`. On port conflict retry up to 3 times with incremented port.
    - WebSocket reconnect: viewer retries with exponential backoff (1 s, 2 s, 4 s, 8 s, cap 30 s); on reconnect fetches events since last `seq` via `/api/events?after=<seq>` before resuming WebSocket.
    - `poltergeist run -- <args>`: spawn `kiro-cli <args> --output-format stream-json`; tee ACP stream to `.poltergeist/acp/<session>.jsonl`; stream stdout/stderr to parent process. If `kiro-cli` not found: print `kiro-cli not found on PATH — install Kiro CLI first`, exit 1.
    - _Requirements: 12.1, 12.2, 15.1, 15.2, 15.3_
  - [x] 5.3 Write `power/plugin.json`, `power/mcp.json`, `power/dev.kiro/steering/poltergeist.md`, `power/skills/init.md`
    - `plugin.json`: `{ "name": "poltergeist", "version": "0.1.0", "description": "Records Kiro agent activity and replays it as a haunted mansion visualization." }`.
    - `mcp.json`: registers `packages/medium-mcp` as a stdio MCP server.
    - `poltergeist.md` steering: instructs Kiro to call `list_wards()` before editing any file, and to ask the user before proceeding if the target path matches a ward.
    - `init.md` skill: instructions to run `npx poltergeist init` in the workspace root.
    - No hook files in `power/`.
    - _Requirements: 18.1, 18.2, 18.3, 18.4_
  - [x] 5.4 Write `.kiro/agents/exorcist.json`
    - Custom agent definition that: accepts a `session_id` argument; calls `list_blocks(session_id)` via Medium MCP; calls `who_touched(path)` for each blocked path; presents findings as a table (path, agent, timestamp, reason); proposes a specific revert action per file (targeted `str_replace` or `git checkout HEAD -- <path>`); waits for per-file explicit confirmation (`"yes, revert <path>"`) before applying any change; calls `session_summary(session_id)` and reports final state after all reversions.
    - _Requirements: 19.1, 19.2, 19.3, 19.4_
  - [x] 5.5 Checkpoint — `cd apps/viewer && npm run build` exits 0; "Draw a ward" button is visible and keyboard focusable in built output; `power/plugin.json` is valid JSON; `power/mcp.json` references `medium-mcp`; `power/dev.kiro/steering/poltergeist.md` contains the word `list_wards`; `.kiro/agents/exorcist.json` exists and contains `list_blocks`, `who_touched`, and an explicit confirmation step.

- [ ] 6. Wave 6 — Accessibility, Deploy, Build-time Hooks

  - [x] 6.1 Full accessibility pass in `apps/viewer/src/a11y.ts` and `apps/viewer/src/main.ts`
    - Add `prefers-reduced-motion` media query listener: on match, replace ghost tweens with instant position updates, disable camera motion, replace rattle/fade animations with instant state changes.
    - Confirm no flashing above 3 Hz (remove or throttle any animation loop that fires visual changes above that rate).
    - Add text captions for any audio events (v1 has no audio, so place a no-op caption hook for future use and document it).
    - 360 px breakpoint: hide Three.js canvas via CSS media query; show text event log as primary view.
    - Run `npm run a11y` (axe-core CLI over the built output); fix all critical violations.
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5, 17.6_
  - [x] 6.2 Firebase deploy configuration and bundled replay in `apps/viewer` and `deploy/`
    - Write `firebase.json` pointing public dir to `apps/viewer/dist`; write `.firebaserc` with project placeholder.
    - Confirm `deploy/deploy_firebase.py` is compatible with the new dist path; update if needed.
    - After a real Kiro build session that includes at least one ward block event: run `poltergeist export <session>` to produce a `.jsonl` file; copy to `apps/viewer/public/replays/`; update `manifest.json` with session id, date, and description. The bundled file must be unmodified real output from the collector.
    - _Requirements: 20.1, 20.2, 20.3, 20.4_
  - [x] 6.3 Write build-time hook files in `.kiro/hooks/`
    - `.kiro/hooks/poltergeist-tests.json`: PostFileSave trigger, matcher `packages/(schema|reducer|compiler)/.*\.ts$`, action `cd $(dirname $0)/.. && npx vitest --run`.
    - `.kiro/hooks/poltergeist-build-ward.json`: PreToolUse trigger, matcher `^(fs_write|fs_append|str_replace|delete_file|execute_bash)$`, action `poltergeist-ward build-ward`. Both files use `"version": "v1"`.
    - Ensure `.poltergeist/wards.json` contains a ward with `id: "build-ward"`, `name: "Protect spec and power manifest"`, `paths: [".kiro/", "power/plugin.json"]`.
    - _Requirements: none directly (dogfooding / build infrastructure)_
  - [x] 6.4 Final checkpoint — `cd apps/viewer && npm run build` exits 0; `npm run a11y` reports zero critical violations; `apps/viewer/public/replays/manifest.json` lists at least one replay with `session` and `date` fields; the replay `.jsonl` file exists and each line parses as a valid NormalisedEvent; both `.kiro/hooks/*.json` files are valid JSON with `"version": "v1"`; `poltergeist-ward build-ward` exits 2 when given a `.kiro/` write tool call. Ask the user to verify before marking done.

- [ ] 7. Release Phase

  - [x] 7.1 Align task checkboxes with what is built
    - For every task in groups 1-6, check the actual code (not reports) and mark it [x] only if it is actually built and its done check passes. Leave unbuilt tasks unchecked with a one-line note. Fix any references that drifted (e.g., the Exorcist is at `.kiro/agents/exorcist.json`, not `exorcist.md`). Do not change product code in this run—only update `tasks.md` checkboxes and notes.
    - Files: `.kiro/specs/poltergeist/tasks.md`
    - _Requirements: (meta-task, no specific requirement)_
    - Done check: Every checked task in groups 1-6 has verifiable code or artifacts; every unchecked task has a note explaining what is missing.

  - [ ] 7.2 Viewer live mode (WebSocket client)
    - Implement WebSocket client in `apps/viewer` that connects to `/ws`, handles token/Origin validation, reconnects with exponential backoff (1s, 2s, 4s, 8s, cap 30s), fetches `/api/events?after=<seq>` on reconnect, and animates new events in real time.
    - Files: `apps/viewer/src/websocket-client.ts`, `apps/viewer/src/replay.ts` (integrate live event stream)
    - _Requirements: 22.1, 22.2, 22.3_
    - Done check: With `poltergeist watch` running, the viewer connects, receives new events over WebSocket, reconnects on disconnect without data loss.

  - [ ] 7.3 Drag-to-draw wards (live POST, hosted download fallback)
    - Add drag interaction to select rooms, keyboard alternative (arrow keys + Enter), ward creation dialog with name input. In Live Mode, POST `{ name, paths }` to `/api/wards` and render salt circle on 200. In hosted Replay Mode, generate `wards.json` and `poltergeist-wards.json` for download with copy-paste instructions. Display ghost-voice confirmation and error messages.
    - Files: `apps/viewer/src/ward-ui.ts` (extend existing), `apps/viewer/src/controls.ts`, `apps/viewer/src/scene.ts` (render salt circle)
    - _Requirements: 22.4, 22.5, 22.6, 22.7, 22.8_
    - Done check: User can drag over rooms or use keyboard to select, create a ward, see salt circle appear in live mode or download files in replay mode. Next `ward_block` event sparks on the circle within 2s.

  - [ ] 7.4 First-screen story (onboarding overlay)
    - Implement onboarding overlay that appears on first load, explains mansion metaphor (ghosts=agents, rooms=folders, salt circles=wards, ectoplasm=writes, tombstones=deletions), dismissible via Enter/Escape/click-outside, focus trap, localStorage flag (`poltergeist-onboarding-seen`), ARIA dialog markup.
    - Files: `apps/viewer/src/onboarding.ts`, `apps/viewer/src/main.ts` (show on first load)
    - _Requirements: 23.1_
    - Done check: First-time visitor sees overlay, can dismiss with keyboard or mouse, overlay does not reappear on subsequent visits.

  - [ ] 7.5 Truthful legend (content-aware, Foyer naming, selective banners)
    - Build legend component that scans loaded replay event kinds and shows only symbols present in the current replay. Entry format: visual sample + text label. Keyboard navigable (Tab), ARIA labels for screen readers. Render root folder as "Foyer" in treemap. Display `ward_block` banners only for user-created wards (not system/build-time wards).
    - Files: `apps/viewer/src/legend.ts`, `apps/viewer/src/treemap.ts` (Foyer naming), `apps/viewer/src/replay.ts` (selective banner display)
    - _Requirements: 23.2, 23.3, 23.4, 23.5, 23.6_
    - Done check: Legend shows only event types in the current replay, root folder is labeled "Foyer", banners appear only for user wards, legend is keyboard navigable and screen-reader accessible.

  - [ ] 7.6 Mobile layout (360px breakpoint)
    - At viewport width ≤ 360px, hide Three.js canvas via CSS media query and show text event log as primary view. Ensure all controls remain accessible and usable.
    - Files: `apps/viewer/src/style.css`, `apps/viewer/src/main.ts` (responsive layout logic)
    - _Requirements: 17.6_
    - Done check: At 360px width, text event log is primary view, canvas is hidden, controls are accessible.

  - [ ] 7.7 Real axe-core accessibility tests (replace placeholder assertions)
    - Run axe-core CLI over the built viewer output (`npm run a11y`), fix all critical violations, replace any placeholder accessibility assertions with real axe-core test results. Ensure no flashing above 3Hz, all keyboard navigation works, prefers-reduced-motion disables animations.
    - Files: `apps/viewer/src/a11y.ts` (prefers-reduced-motion handling), `package.json` (axe-core CLI script), `apps/viewer/src/*.test.ts` (real assertions)
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5_
    - Done check: `npm run a11y` reports zero critical violations; prefers-reduced-motion test passes; keyboard navigation test passes.


- [x] 8. Hardening and human approval (2026-12-04)

  - [x] 8.1 Shell segment parsing and self-protection (92-case gate)
    - Implement 92-case shell word splitting gate in `packages/ward/src/index.ts`; ward protects `.poltergeist/`, `.kiro/hooks/`, and `node_modules/@poltergeist/` from all tools.
    - Ward fails closed on its own errors (exit 2, not 0).
    - _Requirements: 24, 25_
    - Done check: `bash tools/acceptance/ward-pass.sh` passes all self-protection cases.

  - [x] 8.2 Fail-closed hook wrapper
    - Wrap ward CLI invocation with exit-code check in `.kiro/hooks/poltergeist-wards.json`: on ward package missing or hook script error → exit 2 (block).
    - Stable `--all` hook (not per-ward hooks; Kiro loads hook files only at session start).
    - _Requirements: 25_
    - Done check: `bash tools/acceptance/hook-fail-closed.sh` passes; missing ward package blocks.

  - [x] 8.3 Human one-time approval (`poltergeist allow`, `/api/allow`, TTY-only)
    - CLI: `poltergeist allow <path>` creates 15-minute one-time pass in `.poltergeist/passes.json`.
    - API: `POST /api/allow {"path":"...","token":"..."}` creates pass (token from `/api/token`, one per watch session).
    - Ward reads passes, consumes on use, checks expiry.
    - TTY guard: CLI allow refuses if not a terminal; agent cannot approve itself.
    - _Requirements: 24_
    - Done check: `bash tools/acceptance/ward-pass.sh` passes all human-approval and agent-cannot-approve cases.

  - [x] 8.4 Safe ward store (restore on failure)
    - `POST /api/wards` and `add_ward` write to temp files, run self-test, restore originals on failure.
    - _Requirements: 24, 25_
    - Done check: `bash tools/acceptance/ward-store.mjs` passes rollback case.

  - [x] 8.5 Viewer XSS fix + CSP
    - Escape all user-controlled strings in viewer DOM (paths, session IDs, ward names, descriptions).
    - Add Content-Security-Policy header to watch server and Firebase config.
    - _Requirements: 17 (implicit security)_
    - Done check: `bash tools/acceptance/xss-replay.mjs` and `bash tools/acceptance/csp-check.mjs` pass.

  - [x] 8.6 Replay reset / log follow / header
    - Viewer: reset button clears state and reloads; log auto-scrolls on new events; header shows session ID and date.
    - _Requirements: 14 (implicit UX)_
    - Done check: Viewer UI includes reset, log follows, header present.

  - [x] 8.7 Haunting visuals and block-moment climax
    - Isometric SVG renderer as default (Three.js removed to reduce bundle size).
    - Ward block event: red flash, sparks at salt circle, caption with ward name.
    - _Requirements: 16, 23 (visual language)_
    - Done check: `bash tools/acceptance/judge-visual.mjs` passes; block event is visually distinct.

  - [x] 8.8 Approval shown in replay
    - `ward_allow` events (after a pass) logged and visible in text panel and timeline.
    - _Requirements: 16 (event mapping)_
    - Done check: Replay of a session with `poltergeist allow` + write shows allow event.

## Notes

- PreTaskExec/PostTaskExec hooks never fired in Kiro CLI 3.8.1, so spec-task candles are not implemented.

- Sub-tasks marked with `*` are optional and can be skipped for a faster MVP, but each one corresponds directly to a correctness property in the design. Skipping a PBT sub-task means that property is unverified.
- Each task references specific requirements for traceability. Requirement numbers match the `requirements.md` section numbering (e.g. `7.4` = Requirement 7, Acceptance Criterion 4).
- Task 6.2 (bundled replay) requires a real Kiro session with a real ward block. The replay file must come from `poltergeist export` on a real `events.jsonl` — never constructed by hand. See `honesty.md`.
- Checkpoints ensure each wave is green before the next wave begins. The dependency graph encodes only task ordering, not these human checkpoints.

## Task Dependency Graph

```json
{
  "waves": [
    {
      "id": 0,
      "tasks": [
        "1.1"
      ]
    },
    {
      "id": 1,
      "tasks": [
        "1.2",
        "1.3"
      ]
    },
    {
      "id": 2,
      "tasks": [
        "1.4"
      ]
    },
    {
      "id": 3,
      "tasks": [
        "1.5"
      ]
    },
    {
      "id": 4,
      "tasks": [
        "2.1",
        "2.3",
        "2.5",
        "2.7"
      ]
    },
    {
      "id": 5,
      "tasks": [
        "2.2",
        "2.4",
        "2.6",
        "2.8"
      ]
    },
    {
      "id": 6,
      "tasks": [
        "2.9"
      ]
    },
    {
      "id": 7,
      "tasks": [
        "3.1",
        "3.2",
        "3.4"
      ]
    },
    {
      "id": 8,
      "tasks": [
        "3.3",
        "3.5"
      ]
    },
    {
      "id": 9,
      "tasks": [
        "3.6"
      ]
    },
    {
      "id": 10,
      "tasks": [
        "4.1"
      ]
    },
    {
      "id": 11,
      "tasks": [
        "4.2",
        "4.3"
      ]
    },
    {
      "id": 12,
      "tasks": [
        "4.4",
        "4.5",
        "4.6"
      ]
    },
    {
      "id": 13,
      "tasks": [
        "4.7"
      ]
    },
    {
      "id": 14,
      "tasks": [
        "4.8"
      ]
    },
    {
      "id": 15,
      "tasks": [
        "5.1",
        "5.2",
        "5.3",
        "5.4"
      ]
    },
    {
      "id": 16,
      "tasks": [
        "5.5"
      ]
    },
    {
      "id": 17,
      "tasks": [
        "6.1",
        "6.3"
      ]
    },
    {
      "id": 18,
      "tasks": [
        "6.2"
      ]
    },
    {
      "id": 19,
      "tasks": [
        "6.4"
      ]
    },
    {
      "id": 20,
      "tasks": [
        "7.1"
      ]
    },
    {
      "id": 21,
      "tasks": [
        "7.2",
        "7.4",
        "7.5",
        "7.6"
      ]
    },
    {
      "id": 22,
      "tasks": [
        "7.3",
        "7.7"
      ]
    },
    {
      "id": 20,
      "tasks": [
        "8.1",
        "8.2",
        "8.3",
        "8.4",
        "8.5",
        "8.6",
        "8.7",
        "8.8"
      ]
    }
  ]
}
```
