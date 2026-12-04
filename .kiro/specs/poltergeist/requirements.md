# Requirements Document

## Introduction

Poltergeist is a developer tool that records what Kiro agents do in a repository and replays those activities as a haunted mansion visualization. It lets users draw "wards" that become real Kiro hooks blocking agents from protected paths. The tool addresses the gap developers face today: after an unattended agent run, they receive only a diff and a chat log with no visibility into which agent touched which file, what was blocked, or whether an agent accessed paths it should not have.

Poltergeist is a TypeScript monorepo (Node 22, npm workspaces) with these packages: `packages/schema`, `packages/collector`, `packages/ward`, `packages/compiler`, `packages/reducer`, `packages/cli`, `packages/medium-mcp`, `apps/viewer`, and `power/`.

## Glossary

- **Collector**: The `poltergeist-hook` CLI process that receives hook events from Kiro and appends normalised events to the log.
- **Ward**: A named rule that blocks agent writes or shell commands targeting a protected directory path.
- **Ward Compiler**: The pure function `compileWard(ward) -> HookFile` in `packages/compiler`.
- **Reducer**: The pure function `reduce(events, t) -> HouseState` in `packages/reducer`.
- **HouseState**: The derived state of rooms, ghosts, per-file marks, blocks, and candles at a given timestamp.
- **NormalisedEvent**: A single log entry conforming to the event schema defined in `packages/schema`.
- **Collector_Hook**: The `poltergeist-hook <TRIGGER>` CLI entry point that reads from stdin and appends to `.poltergeist/events.jsonl`.
- **Ward_CLI**: The `poltergeist-ward <ward-id>` CLI entry point that evaluates PreToolUse events against `.poltergeist/wards.json`.
- **CLI**: The `packages/cli` package providing `poltergeist init`, `poltergeist run`, `poltergeist watch`, and `poltergeist export`.
- **Viewer**: The `apps/viewer` application built with Vite, TypeScript, and Three.js.
- **Medium_MCP**: The stdio MCP server in `packages/medium-mcp`.
- **Exorcist**: The custom Kiro agent defined at `.kiro/agents/exorcist.md`.
- **ACP_Stream**: The `--output-format stream-json` output of `kiro-cli` carrying per-sub-agent attribution via `_meta.kiro.agentSubtaskId`.
- **HookFile**: A `.kiro/hooks/*.json` file with `"version": "v1"` that registers a hook command with Kiro.
- **Replay_Mode**: A Viewer mode that loads a `.jsonl` file (bundled or user-dropped) and plays back the session.
- **Live_Mode**: A Viewer mode that connects to a local WebSocket served by `poltergeist watch` and streams new events.
- **Session**: A single Kiro agent run identified by a `session_id` string.
- **Ghost**: A visual representation of one agent or sub-agent in the Viewer.
- **Room**: A visual representation of a repository folder in the Viewer.

## Requirements

### Requirement 1: Normalised Event Schema

**User Story:** As a developer, I want all Poltergeist packages to share a single, versioned event schema, so that I can rely on a stable contract between the collector, reducer, viewer, and MCP server.

#### Acceptance Criteria

1. THE Schema SHALL define the NormalisedEvent as: `{ v: 1, ts: number (ms), source: "hook"|"acp", session: string, agent: { kind: "main"|"subagent"|"unknown", id?: string, name?: string }, kind: "session_start"|"prompt"|"tool_pre"|"tool_post"|"file_create"|"file_save"|"file_delete"|"subagent_stop"|"task_pre"|"task_post"|"ward_block"|"ward_allow"|"stop"|"session_end"|"unknown", tool?: string, op?: "read"|"write"|"shell"|"subagent"|"other", paths: string[] (repo-relative, POSIX), ok?: boolean, detail?: string (≤ 300 chars), raw_ref?: string }`.
2. THE Schema SHALL export TypeScript types and a parser function that produces a NormalisedEvent from any input.
3. THE Schema SHALL contain no I/O code and no runtime dependencies outside the TypeScript standard library types.
4. WHEN a `detail` field is set, THE Schema SHALL enforce that its length does not exceed 300 characters.
5. THE Schema SHALL represent paths as POSIX-style strings relative to the repository root.
6. THE Schema SHALL include a `seq` field (number, non-negative integer) that is monotonically increasing within a writer process, combined from the wall-clock millisecond timestamp and a per-line counter per source (e.g. `ts * 1000 + (lineCounter % 1000)`). `seq` is used for stable ordering when two events share the same `ts`.
7. THE Collector_Hook SHALL write each NormalisedEvent line using a single O_APPEND write of under 4 KiB so that concurrent hook processes never interleave partial lines.

### Requirement 2: Event Normaliser Totality [PBT]

**User Story:** As a developer, I want the event normaliser to handle any input without throwing, so that a malformed or unexpected hook payload never crashes the collector or breaks the agent's session.

#### Acceptance Criteria

1. WHEN the Collector_Hook receives any JSON value on stdin, THE Schema parser SHALL return a NormalisedEvent and SHALL NOT throw an exception.
2. WHEN the Schema parser receives a JSON value whose `hook_event_name` does not match a known kind, THE Schema parser SHALL return a NormalisedEvent with `kind` set to `"unknown"`.
3. WHEN the Schema parser receives a value that is not valid JSON, THE Schema parser SHALL return a NormalisedEvent with `kind` set to `"unknown"`.
4. FOR ALL JSON values on stdin, THE Schema parser SHALL produce a NormalisedEvent in which every required field is present and of the correct type (correctness property — exhaustive input coverage via property-based testing).

### Requirement 3: Collector Reliability

**User Story:** As a developer running Kiro unattended, I want the collector to never block or crash the agent, so that Poltergeist's presence never delays or interrupts a Kiro session.

#### Acceptance Criteria

1. WHEN the Collector_Hook is invoked with any input, THE Collector_Hook SHALL exit with code 0.
2. WHEN the Collector_Hook encounters an internal error during normalisation or file I/O, THE Collector_Hook SHALL write the error to `.poltergeist/collector-errors.log` and SHALL exit with code 0.
3. THE Collector_Hook p95 wall-clock time from stdin close to process exit SHALL be under 100 ms, measured over 100 consecutive invocations. The measurement SHALL be reported and the report stored; the criterion is a measured p95, not an asserted constant.
4. THE Collector_Hook SHALL write only to files within the `.poltergeist/` directory of the workspace root.
5. WHEN the Collector_Hook appends a NormalisedEvent, THE Collector_Hook SHALL write exactly one JSON line terminated by a newline to `.poltergeist/events.jsonl`.

### Requirement 4: Privacy — Paths Not Contents

**User Story:** As a developer, I want Poltergeist to record paths and tool names but never file contents or prompt text, so that my source code and AI conversations are not persisted in the event log by default.

#### Acceptance Criteria

1. THE Collector_Hook SHALL omit `text`, `oldStr`, `newStr`, and `tool_response` bodies from NormalisedEvents before appending them to the log.
2. THE Collector_Hook SHALL omit the `prompt` field from `UserPromptSubmit` hook events by default.
3. WHERE prompt logging is explicitly enabled by the user, THE Collector_Hook SHALL store prompt text in the event log.
4. THE Medium_MCP SHALL return only paths, tool names, timestamps, and decision outcomes in its tool responses, never file contents.

### Requirement 5: Sub-Agent Attribution

**User Story:** As a developer, I want sub-agent attribution performed as a separate pure `attribute(events)` pass over the ordered event sequence, so that the per-event parser stays simple and attribution logic is independently testable.

#### Acceptance Criteria

1. `packages/schema` SHALL export a pure function `attribute(events: NormalisedEvent[]) -> NormalisedEvent[]` that operates on a fully ordered event sequence (sorted by `(ts, seq)`).
2. THE `attribute` function SHALL assign `agent.kind = "subagent"` to events that fall between a `tool_pre` for `invoke_sub_agent` and the matching `subagent_stop`, using the bracket pair to identify the sub-agent span.
3. WHEN sub-agent brackets overlap or are ambiguous, THE `attribute` function SHALL set `agent.kind = "unknown"` and SHALL NOT guess the agent identity.
4. WHEN processing ACP stream events carrying `_meta.kiro.agentSubtaskId`, THE `attribute` function SHALL set `agent.id` to that value.
5. WHEN a `subagent_stop` event is processed, THE `attribute` function SHALL propagate `agent.name` from the event's `agent_name` field and `agent.id` from the `agent_id` field back to all events in the matching bracket.

### Requirement 6: Ward Blocking

**User Story:** As a developer, I want to define wards that prevent agents from writing to protected paths, so that guardrails are enforced automatically without hand-writing hook JSON.

#### Acceptance Criteria

1. WHEN the Ward_CLI is invoked for a `PreToolUse` event and the tool is `fs_write`, `fs_append`, `str_replace`, or `delete_file`, THE Ward_CLI SHALL evaluate whether `tool_input.path` is inside a warded directory.
2. WHEN the Ward_CLI is invoked for a `PreToolUse` event and the tool is `execute_bash`, THE Ward_CLI SHALL evaluate whether any warded path appears as a path token in `tool_input.command`.
3. WHEN a warded path match is found, THE Ward_CLI SHALL exit with code 2 and write a one-line reason to stderr in the form: `Blocked by ward '<name>': <action> under <path> is not allowed. Ask the user.`
4. WHEN no warded path match is found, THE Ward_CLI SHALL exit with code 0.
5. THE Ward_CLI SHALL log every block and allow decision as a NormalisedEvent of kind `ward_block` or `ward_allow` to `.poltergeist/events.jsonl`.
6. THE Ward_CLI SHALL read ward definitions from `.poltergeist/wards.json` at startup.

### Requirement 7: Ward Path Matching Exactness [PBT]

**User Story:** As a developer, I want ward path matching to use segment-level prefix logic, so that a ward on `infra/` does not accidentally block writes to `infra2/` or any path that is merely a string prefix.

#### Acceptance Criteria

1. A path P is inside warded directory D if and only if D's normalised segments are equal to the first len(D) segments of P (segment equality, not string prefix). Both P and D MUST be normalised: POSIX separators, repo-relative, resolve "." and "..", strip trailing slash.
2. WHEN a ward covers directory `infra/` and the file path is `infra2/prod.tf`, THE Ward_CLI SHALL allow the tool call because segment `infra2` does not equal segment `infra`.
3. WHEN a path resolves to above the repository root (e.g. contains unresolvable `..` segments), THE Ward_CLI SHALL treat it as outside every ward and SHALL allow the tool call.
4. FOR ALL combinations of warded directory sets and file paths, THE Ward_CLI SHALL decide "block" if and only if D's normalised segments equal the first len(D) segments of P (correctness property — exhaustive path combination coverage via property-based testing).

### Requirement 8: Ward execute_bash Blocking [PBT]

**User Story:** As a developer, I want the ward to also block shell commands that reference warded paths, so that an agent cannot bypass a file-write ward by using a shell command instead.

#### Acceptance Criteria

1. WHEN a `PreToolUse` event for `execute_bash` is evaluated, THE Ward_CLI SHALL split `tool_input.command` into path tokens by standard shell word splitting.
2. WHEN any resolved path token in `tool_input.command` matches a warded directory using segment-level prefix matching, THE Ward_CLI SHALL block the command and exit with code 2.
3. FOR ALL combinations of warded directory sets and shell command strings, THE Ward_CLI SHALL block if and only if a warded path appears as a path token in the command (correctness property — exhaustive shell command coverage via property-based testing).
4. THE Ward_CLI documentation SHALL state that `execute_bash` inspection is a heuristic and does not constitute a sandbox.

### Requirement 9: Ward Compiler Exactness [PBT]

**User Story:** As a developer, I want the ward compiler to produce a valid Kiro hook file that matches exactly the same paths the ward evaluates, so that there is no gap between what the hook file matches and what the ward enforces.

#### Acceptance Criteria

1. THE Ward_Compiler SHALL accept a ward definition and return a HookFile object conforming to Kiro hook format `"version": "v1"` with trigger `PreToolUse` and matcher `^(fs_write|fs_append|str_replace|delete_file|execute_bash)$`.
2. THE Ward_Compiler SHALL set the hook command to invoke the `poltergeist-ward` CLI with the ward identifier.
3. THE Ward_Compiler SHALL be a pure function with no I/O side effects.
4. FOR ALL ward definition sets, decisions made by the Ward_CLI logic using `.poltergeist/wards.json` SHALL equal decisions derived by: compiling those wards to a HookFile, extracting the ward id, and re-running the Ward_CLI with that id — for any tool call input (correctness property — round-trip equivalence, exhaustive ward set and tool call coverage via property-based testing).

### Requirement 10: Reducer Chunking Invariance [PBT]

**User Story:** As a developer, I want the event reducer to produce identical HouseState regardless of how the event log is split or batched, so that incremental streaming and full-batch replay give the same result.

#### Acceptance Criteria

1. THE Reducer SHALL define a pure `step(state: HouseState, event: NormalisedEvent) -> HouseState` function and a `reduceFrom(state: HouseState, events: NormalisedEvent[]) -> HouseState` function defined as `fold(step, state, events)`.
2. `reduce(events: NormalisedEvent[], t: number) -> HouseState` SHALL equal `reduceFrom(initialState, events sorted by (ts, seq) with ts ≤ t)`.
3. FOR ALL event arrays and all split points k, `reduceFrom(reduceFrom(initialState, events[0..k]), events[k..])` SHALL equal `reduceFrom(initialState, events)` (correctness property — chunking invariance, exhaustive split-point coverage via property-based testing). Events MUST be sorted by `(ts, seq)` before any split.
4. WHEN `reduce` receives an event of an unknown or future kind, THE Reducer SHALL ignore that event and SHALL NOT throw.

### Requirement 11: CLI Initialisation

**User Story:** As a developer, I want `poltergeist init` to set up the collector hooks and log directory in one command, so that I can start recording agent activity with minimal manual configuration.

#### Acceptance Criteria

1. WHEN `poltergeist init` is run in a workspace, THE CLI SHALL create the `.poltergeist/` directory if it does not exist.
2. WHEN `poltergeist init` is run in a workspace, THE CLI SHALL write a Kiro HookFile that registers the Collector_Hook command for all supported Kiro trigger events.
3. WHEN `poltergeist init` is run in a workspace that already has a `.poltergeist/` directory and hook file, THE CLI SHALL complete without error and SHALL NOT overwrite existing event logs.
4. THE CLI SHALL add `.poltergeist/` to `.gitignore` if not already present.
5. THE CLI SHALL NOT add `.kiro/` or any sub-path of `.kiro/` to `.gitignore`.
6. WHEN `poltergeist init` is run multiple times, THE CLI SHALL produce the same end state as running it once (idempotent).

### Requirement 12: CLI Session Commands

**User Story:** As a developer, I want CLI commands to run, watch, and export Kiro sessions with Poltergeist logging, so that I can record and share agent activity without manually wiring up the ACP stream.

#### Acceptance Criteria

1. WHEN `poltergeist run -- <kiro-cli args>` is executed, THE CLI SHALL invoke `kiro-cli` with the provided arguments plus `--output-format stream-json` and SHALL write ACP stream events to `.poltergeist/acp/<session>.jsonl` (not to `events.jsonl`).
2. WHEN `poltergeist watch` is executed, THE CLI SHALL serve the Viewer locally and stream new events from `.poltergeist/events.jsonl` to the Viewer over a WebSocket connection.
3. WHEN `poltergeist export <session>` is executed, THE CLI SHALL write a self-contained replay file containing all NormalisedEvents for the specified session identifier.
4. WHEN `poltergeist export` is given a session identifier that does not exist in the log, THE CLI SHALL report an error and exit with a non-zero code.
5. THE CLI SHALL provide a pure `merge(hookEvents: NormalisedEvent[], acpEvents: NormalisedEvent[]) -> NormalisedEvent[]` function. This function uses ACP events ONLY to enrich agent attribution on matching hook tool events (same session, same tool, overlapping paths, within 2 seconds). Unmatched ACP tool events are appended to the output with `source: "acp"`.
6. FOR ALL pairs of hook and ACP event arrays, `merge` SHALL produce at most one output event per distinct tool call (correctness property — no duplicates, exhaustive coverage via property-based testing).

### Requirement 13: Medium MCP Server

**User Story:** As a Kiro agent, I want to query Poltergeist's activity log through MCP tools, so that I can understand what other agents have done before editing a file or proposing a revert.

#### Acceptance Criteria

1. THE Medium_MCP SHALL implement the stdio MCP protocol and expose the following tools: `who_touched(path)`, `session_summary(session_id)`, `list_blocks(session_id?)`, `list_wards()`, and `add_ward(name, paths[])`.
2. WHEN `who_touched(path)` is called, THE Medium_MCP SHALL return all NormalisedEvents with `op` of `"write"` or `"read"` whose `paths` array contains the specified path.
3. WHEN `session_summary(session_id)` is called, THE Medium_MCP SHALL return a summary of agent activity for that session including agent identities, file counts by operation type, and block count.
4. WHEN `list_blocks(session_id?)` is called, THE Medium_MCP SHALL return all NormalisedEvents of kind `ward_block`, optionally filtered to the specified session.
5. WHEN `add_ward(name, paths[])` is called, THE Medium_MCP SHALL append a new ward definition to `.poltergeist/wards.json` and return the updated ward list.
6. THE Medium_MCP SHALL return only paths, tool names, timestamps, and decision outcomes; it SHALL NOT return file contents.

### Requirement 14: Viewer Replay Mode

**User Story:** As a reviewer or judge, I want to load a session replay in a browser with no installation, so that I can inspect agent activity without setting up a local environment.

#### Acceptance Criteria

1. THE Viewer SHALL operate in Replay_Mode when a `.jsonl` file is loaded from disk or from a bundled file.
2. WHEN Replay_Mode is active, THE Viewer SHALL render one Three.js scene in which each Room is a region of the mansion floor plan, sized by a squarified treemap of file count.
3. WHEN Replay_Mode is active, THE Viewer SHALL display one Ghost per agent, labelled with the agent name and assigned a unique colour.
4. THE Viewer SHALL function fully after initial page load with no further network requests.
5. WHEN hosted on Firebase Hosting, THE Viewer SHALL load and play bundled replay files without any local installation.
6. THE Viewer SHALL include a timeline scrubber with play, pause, and speed controls at 1×, 4×, and 16×.

### Requirement 15: Viewer Live Mode

**User Story:** As a developer watching an agent run, I want the Viewer to update in real time as new events arrive, so that I can see agent activity as it happens.

#### Acceptance Criteria

1. WHILE `poltergeist watch` is running, THE Viewer SHALL connect to the local WebSocket and display new NormalisedEvents as they are appended to the log.
2. WHEN the WebSocket connection is lost, THE Viewer SHALL display a reconnecting indicator and attempt to reconnect.
3. WHEN the WebSocket connection is re-established, THE Viewer SHALL resume streaming without data loss for events that arrived while disconnected.

### Requirement 16: Viewer Visual Language

**User Story:** As a user viewing a session replay, I want the visual representation to map agent actions to spooky mansion metaphors, so that the state of the codebase and agent behaviour are immediately legible without reading raw logs.

#### Acceptance Criteria

1. WHEN a `tool_pre` or `tool_post` event with `op: "read"` is replayed, THE Viewer SHALL render a faint glow trail on the path from the Ghost to the target Room.
2. WHEN a `tool_post` event with `op: "write"` is replayed, THE Viewer SHALL apply a green ectoplasm visual effect to the file object in the Room; clicking the object SHALL show a list of edit events without displaying file contents.
3. WHEN an `execute_bash` event with `ok: false` is replayed, THE Viewer SHALL animate the furniture in the affected Room with a rattle effect.
4. WHEN a `task_pre` or `task_post` event is replayed, THE Viewer SHALL place or illuminate a candle in the great hall scene element.
5. WHEN a `ward_block` event is replayed, THE Viewer SHALL display sparks at the salt circle overlay on the blocked path's Room and show a caption with the ward name and blocked path.
6. WHEN a `file_delete` event is replayed, THE Viewer SHALL replace the deleted file's object with a tombstone in the garden scene element.
7. THE Viewer SHALL render the scene using low-poly assets from the Kenney Graveyard Kit and Furniture Kit with moonlight, fog, and bloom post-processing.

### Requirement 17: Viewer Accessibility

**User Story:** As a user who relies on assistive technology or has motion sensitivity, I want the Viewer to be fully accessible, so that the replay is understandable and operable without depending on Three.js visuals.

#### Acceptance Criteria

1. THE Viewer SHALL display a text event log panel alongside the Three.js scene that lists every visual event in a keyboard-navigable, screen-reader-friendly format.
2. THE Viewer SHALL make the timeline scrubber fully operable using keyboard controls.
3. WHEN the user's browser reports `prefers-reduced-motion`, THE Viewer SHALL replace animated ghosts with static position markers and SHALL disable camera motion.
4. THE Viewer SHALL produce no visual flashing above 3 Hz.
5. THE Viewer SHALL provide text captions for all audio events.
6. WHEN the viewport width is 360 px or less, THE Viewer SHALL present the text event log as the primary view.

### Requirement 18: Poltergeist Power

**User Story:** As a Kiro user, I want to install Poltergeist as a Kiro power, so that I get the Medium MCP tools and steering guidance available in every session without manual configuration.

#### Acceptance Criteria

1. THE Power SHALL include a `plugin.json` and `mcp.json` that register the Medium_MCP as a Kiro MCP server.
2. THE Power SHALL include steering files in `dev.kiro/steering/` that instruct Kiro to call `list_wards` before editing a warded path.
3. THE Power SHALL include a skill that runs `npx poltergeist init` in the workspace.
4. THE Power SHALL NOT ship hook files, because hooks must be installed by `poltergeist init` per Kiro's power constraints.

### Requirement 19: Exorcist Agent

**User Story:** As a developer, I want an Exorcist agent that reviews a session and proposes reverting changes that touched warded paths or occurred after a block, so that I can recover from unintended agent edits without manual diffing.

#### Acceptance Criteria

1. THE Exorcist SHALL be defined as a custom Kiro agent at `.kiro/agents/exorcist.md`.
2. WHEN invoked with a session identifier, THE Exorcist SHALL query the Medium_MCP for all events in that session and identify files written after a `ward_block` event or under a warded path.
3. WHEN flagged files are identified, THE Exorcist SHALL propose specific revert actions for each file and SHALL NOT apply any change without explicit user confirmation.
4. THE Exorcist SHALL list its findings in a structured format showing path, agent, timestamp, and reason for flagging.

### Requirement 20: Dogfooding and Demo Replays

**User Story:** As a demo viewer or judge, I want the hosted site to include at least one real recorded Kiro session as a bundled replay, so that the product is immediately demonstrable with no setup.

#### Acceptance Criteria

1. THE Viewer SHALL bundle at least one replay file derived from a real recorded Kiro session that built Poltergeist itself.
2. THE Viewer SHALL NOT include any fabricated or synthetic replay files presented as real sessions.
3. WHEN a bundled replay includes a ward block event, the block SHALL correspond to a real ward that fired during the recorded session.
4. THE Viewer bundle SHALL record the session identifier and date of each bundled replay in a manifest file.

### Requirement 21: Draw a Ward

**User Story:** As a developer, I want to select rooms in the Viewer and press "Draw a ward" so that a ward is created without editing JSON files, and I can see the salt circle appear immediately.

#### Acceptance Criteria

1. THE Viewer SHALL present a "Draw a ward" primary action that is keyboard accessible and visible on the main screen.
2. WHEN one or more Rooms are selected and "Draw a ward" is activated, THE Viewer SHALL prompt the user for a ward name and confirm the selected paths.
3. WHEN operating in Live_Mode and a ward is confirmed, THE Viewer SHALL POST the ward definition to the local `poltergeist watch` server, which SHALL write the updated `.poltergeist/wards.json` and regenerate `.kiro/hooks/poltergeist-wards.json` via `compileWard`.
4. WHEN operating in hosted Replay_Mode (no local server), THE Viewer SHALL offer the generated `.poltergeist/wards.json` and `.kiro/hooks/poltergeist-wards.json` files for download, with copy-paste install instructions.
5. WHEN the ward is successfully created or the files are offered for download, THE Viewer SHALL render a salt circle on the floor of each warded Room.
6. Empty states and error messages related to ward creation SHALL use a friendly ghost voice and SHALL always state what the user should do next.

### Requirement 22: Live Haunting

**User Story:** As a developer watching a live Poltergeist session, I want the viewer to animate new events in real time, let me draw a ward by dragging a salt circle over rooms, and see the next blocked write spark on that circle within 2 seconds, so that I can protect paths and verify the ward works without restarting the agent.

#### Acceptance Criteria

1. WHILE `poltergeist watch` is running, THE Viewer SHALL subscribe to the WebSocket at `/ws` and animate each new event as it arrives.
2. WHEN the WebSocket connection carries a token or Origin check, THE Viewer SHALL include the required credentials.
3. WHEN the WebSocket connection is lost, THE Viewer SHALL attempt to reconnect with exponential backoff and fetch missed events via `/api/events?after=<seq>`.
4. WHEN the user drags a salt circle over one or more rooms in the Viewer, THE Viewer SHALL present a ward creation dialog.
5. WHEN the user confirms a ward in Live_Mode, THE Viewer SHALL POST the ward definition to `/api/wards`.
6. WHEN the POST returns 200, THE Viewer SHALL render the salt circle on each warded room's floor and display a ghost-voice confirmation.
7. WHEN a `ward_block` event is received for a warded path within 2 seconds of the ward creation, THE Viewer SHALL animate red sparks on the salt circle and show the block caption.
8. THE Viewer SHALL provide a keyboard alternative to the drag interaction for drawing wards (e.g., arrow keys to select rooms, Enter to confirm).

### Requirement 23: First-Screen Story

**User Story:** As a first-time visitor, I want to understand within 10 seconds what ghosts, rooms, and circles mean, see consistent agent labels, understand that the root folder is called "Foyer", see banners only for user-created ward blocks, and see a legend that shows only the symbols this replay actually contains, so that I can interpret the visualization without reading external documentation.

#### Acceptance Criteria

1. WHEN the Viewer first loads, THE Viewer SHALL display an onboarding overlay explaining the mansion metaphor: ghosts are agents, rooms are folders, salt circles are wards, ectoplasm marks are writes, tombstones are deletions.
2. THE Viewer SHALL label every ghost consistently throughout the session using the same `agent.name` or `agent.id`.
3. THE Viewer SHALL display the repository root folder as "Foyer" in the mansion floor plan.
4. WHEN a `ward_block` event is replayed, THE Viewer SHALL display a banner caption ONLY if the ward was created by the user via the "Draw a ward" UI or manually installed, not for internal build-time wards.
5. THE Viewer SHALL render a legend that shows only the event kinds and visual symbols present in the currently loaded replay (e.g., if no tombstones exist in the replay, the legend omits the tombstone entry).
6. THE legend SHALL be accessible via keyboard navigation and screen readers.

### Requirement 24: Human One-Time Approval

**User Story:** As a developer, WHEN an agent is blocked by a ward, I want to grant one-time permission for that specific write via a command that only I (not the agent) can run, SO THAT the agent can proceed without permanently removing the ward.

#### Acceptance Criteria

1. WHEN a ward blocks a write, THE ward SHALL include the command `poltergeist allow <path>` in its stderr message to the agent.
2. WHEN `poltergeist allow <path>` is invoked in an interactive terminal (TTY), THE CLI SHALL create a one-time pass for that exact path, valid for 15 minutes, stored in `.poltergeist/passes.json`.
3. WHEN `poltergeist allow` is invoked without a TTY (e.g., piped, redirected, or from a script), THE CLI SHALL refuse and exit with an error, preventing agents from approving themselves.
4. WHEN a warded write occurs and a valid non-expired pass exists for that path, THE ward SHALL consume the pass (delete it), log a `ward_allow` event, and exit 0 (allow).
5. WHEN `poltergeist watch` is running, THE server SHALL expose `POST /api/allow` with token-based authentication (token from `/api/token`, one per session) for browser-based approval.
6. WHEN a pass is consumed or expires, THE ward SHALL NOT reuse it; each pass is single-use.
7. THE acceptance gate `tools/acceptance/ward-pass.sh` SHALL verify: human approval succeeds, agent cannot run `poltergeist allow`, agent cannot call `/api/allow`, agent cannot write `passes.json`.

### Requirement 25: Ward Self-Protection and Fail-Closed

**User Story:** As a developer, I want the ward to protect its own configuration and fail closed on errors, SO THAT agents cannot disable wards by editing ward files or exploiting hook failures.

#### Acceptance Criteria

1. THE ward SHALL treat `.poltergeist/`, `.kiro/hooks/`, and `node_modules/@poltergeist/` as self-protected paths: any write tool or shell command targeting these paths SHALL be blocked, regardless of user-defined wards.
2. WHEN the ward encounters an internal error (cannot read `wards.json`, cannot parse JSON, cannot access `.poltergeist/passes.json`), THE ward SHALL exit 2 (block) with a clear error message, NOT exit 0 (allow).
3. THE stable `--all` hook wrapper in `.kiro/hooks/poltergeist-wards.json` SHALL check the ward exit code and SHALL exit 2 if the ward package is missing or the hook script fails.
4. THE ward SHALL implement shell command segment parsing with 92 test cases covering quotes, escapes, redirects, pipes, and command substitution (see `tools/acceptance/ward-pass.sh`).
5. THE acceptance gate `tools/acceptance/ward-pass.sh` SHALL verify self-protection: attempts to edit `.poltergeist/wards.json`, `.kiro/hooks/*.json`, or `node_modules/@poltergeist/ward/dist/bin.js` are blocked.
6. THE acceptance gate `tools/acceptance/hook-fail-closed.sh` SHALL verify fail-closed behavior: when the ward package is missing, writes are blocked, not allowed.
