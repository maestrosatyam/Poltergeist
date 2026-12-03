# Prompt for Kiro spec mode — Poltergeist

How to use: open the new `poltergeist` repo in Kiro IDE, start a **Feature spec**, paste everything below the line. (CLI alternative: `kiro-cli chat --v3 --mode spec --trust-workspace`.) Let Kiro write requirements → design → tasks; review each before moving on. Turn on Correctness (property-based testing) for the requirements marked [PBT].

---

Build **Poltergeist**: a tool that records what Kiro agents do in a repository and replays it as a haunted mansion, and lets the user draw "wards" that become real Kiro hooks blocking agents from protected paths. Tagline: "Your AI agents are the ghosts in your codebase. See where they went. Ward them off."

## Users and the problem
Developers who run Kiro agents unattended (headless CLI, sub-agents, spec task waves) and reviewers of agent-made changes. Today they get a diff and a chat log; they cannot see which agent touched which file, what was blocked, or whether an agent went somewhere it should not. Guardrail hooks exist but are hand-written JSON.

## Components (monorepo, TypeScript, Node 22, npm workspaces)
1. `packages/schema` — the normalised event type and parsers. Pure, no I/O.
2. `packages/collector` — CLI entry `poltergeist-hook <TRIGGER>`: read hook JSON from stdin, normalise, append one line to `.poltergeist/events.jsonl` in the workspace root, exit 0. Must never block or fail the agent: on any internal error, still exit 0 and write the error to `.poltergeist/collector-errors.log`. Target < 50 ms.
3. `packages/ward` — CLI entry `poltergeist-ward <ward-id>`: for PreToolUse, decide allow/block from `.poltergeist/wards.json`; log the decision as an event; block with exit code 2 and a one-line stderr reason addressed to the agent ("Blocked by ward 'Protect infra': writes under infra/ are not allowed. Ask the user."). Write tools: `fs_write`, `fs_append`, `str_replace`, `delete_file` (path in `tool_input.path`). Shell: `execute_bash` — block if `tool_input.command` mentions a warded path (documented heuristic, not a sandbox).
4. `packages/compiler` — pure function `compileWard(ward) -> HookFile` producing a `.kiro/hooks/poltergeist-wards.json` (`"version": "v1"`, trigger `PreToolUse`, matcher `^(fs_write|fs_append|str_replace|delete_file|execute_bash)$`, command action calling `poltergeist-ward`).
5. `packages/reducer` — pure function `reduce(events, t) -> HouseState` (rooms, ghosts, per-file marks, blocks, candles).
6. `packages/cli` — `npx poltergeist init` (writes collector hook file for all triggers, creates `.poltergeist/`, adds it to .gitignore — never `.kiro/`), `poltergeist run -- <kiro-cli args>` (runs a headless Kiro session with `--output-format stream-json` and tees ACP events into the same log), `poltergeist watch` (serves the viewer locally and streams new events over WebSocket), `poltergeist export <session>` (writes a self-contained replay file).
7. `packages/medium-mcp` — stdio MCP server with tools `who_touched(path)`, `session_summary(session_id)`, `list_blocks(session_id?)`, `list_wards()`, `add_ward(name, paths[])`.
8. `apps/viewer` — Vite + TypeScript + Three.js. Modes: Replay (load bundled replay files or a dropped `.jsonl`) and Live (WebSocket from `watch`). Static build hosted on Firebase Hosting.
9. `power/` — a Kiro power: `plugin.json`, `mcp.json` (medium-mcp), `dev.kiro/steering/` ("before editing a warded path, call list_wards"), and a skill that runs `npx poltergeist init`.
10. `.kiro/agents/exorcist.md` — custom agent that reads a session's events via medium-mcp and proposes reverting changes that touched warded paths or were made after a block.

## Normalised event (normative)
`{ v: 1, ts: number (ms), source: "hook"|"acp", session: string, agent: { kind: "main"|"subagent"|"unknown", id?: string, name?: string }, kind: "session_start"|"prompt"|"tool_pre"|"tool_post"|"file_create"|"file_save"|"file_delete"|"subagent_stop"|"task_pre"|"task_post"|"ward_block"|"ward_allow"|"stop"|"session_end"|"unknown", tool?: string, op?: "read"|"write"|"shell"|"subagent"|"other", paths: string[] (repo-relative, POSIX), ok?: boolean, detail?: string (≤ 300 chars), raw_ref?: string }`

Observed Kiro CLI 3.8.1 hook stdin (use these as fixtures): every event has `hook_event_name`, `cwd`, `session_id`; tool events add `tool_name`, `tool_input` and on post `tool_response`; `read_file {path,offset,limit}`, `fs_write {path,text}`, `str_replace {path,oldStr,newStr,replace_all}`, `execute_bash {command,description,cwd,run_in_background}`, `invoke_sub_agent {name,prompt}`; file events add `file_path`; `SubagentStop` adds `agent_id`, `agent_name`, `last_assistant_message`; `UserPromptSubmit` adds `prompt`. Sub-agent tool calls arrive under the parent `session_id` with no agent field: attribute them by bracketing between `tool_pre invoke_sub_agent` and `subagent_stop`; if brackets overlap, mark `agent.kind = "unknown"` — never guess. ACP stream tool calls carry `_meta.kiro.agentSubtaskId` for sub-agents: use it as `agent.id`. Fixture files: `docs/poltergeist/evidence/2026-12-02_hook_spike/` in the planning repo (copy them in).
Never store file contents: drop `text`, `oldStr`, `newStr`, `tool_response` bodies; keep paths, tool names, exit status.

## Requirements with properties
- [PBT] Normaliser is total: for any JSON value on stdin, it returns an event (possibly `kind: "unknown"`) and never throws.
- [PBT] Reducer is chunking-invariant: reducing events in one batch equals reducing any split of them in order; `reduce(events, t)` depends only on events with `ts ≤ t`.
- [PBT] Ward compiler is exact: for any set of warded directories and any file path, the ward decides "block" iff the path is inside a warded directory (prefix on path segments, not strings: `infra2/` is not inside `infra/`).
- [PBT] Ward decisions for `execute_bash`: blocks iff a warded path appears as a path token in the command.
- Collector never exits non-zero and never writes outside `.poltergeist/`.
- Privacy: no file contents or prompts are stored by default (prompt text opt-in).
- `init` is idempotent and never touches `.gitignore` entries for `.kiro/`.
- Viewer: works with no network after load; Replay works from the hosted site with zero install.

## Visual language (steering file `visual-language.md`)
Low-poly CC0 Kenney Graveyard Kit + Furniture Kit; moonlight, fog, bloom, slow camera. Rooms = top-level folders laid out as a floor plan (squarified treemap by file count), deeper folders as furniture clusters. One ghost per agent (colour + name label). Reads = faint glow trail; writes = green ectoplasm on the file's object (click → list of edits, no contents); failed shell (non-zero exit) = furniture rattles; spec tasks = candles in the hall; ward = salt circle on the floor; block = sparks + caption; deleted file = tombstone in the garden. Timeline scrubber with play/pause and 1×/4×/16× speed.
Accessibility: every visual event also appears in a text event log panel (screen-reader friendly, keyboard navigable); timeline fully keyboard operable; `prefers-reduced-motion` turns ghosts into static markers and disables camera motion; no flashing above 3 Hz; captions for all sound; works at 360 px width with the log as the primary view.
UX rule from the judges: "Scare me, then make it easy." One primary action per screen. Empty states and errors in a friendly ghost voice, but always say what to do next.

## Steering files to create
- `event-contract.md` (inclusion: always) — the normalised event above is the only contract between packages.
- `never-block-the-agent.md` (always) — collector must exit 0; only wards may block, and only with a reason the agent can act on.
- `privacy.md` (always) — paths not contents.
- `visual-language.md` (fileMatch `apps/viewer/**`).
- `honesty.md` (always) — no fabricated sessions: every bundled replay must come from a real recorded Kiro session; never claim a Kiro feature was used unless it was.

## Hooks for building Poltergeist itself
- The collector hook file is installed in this repo from the first session (dogfooding); its logs become demo replays.
- `PostFileSave` on `packages/(schema|reducer|compiler)/.*\.ts$` → run that package's tests.
- `PreToolUse` ward on `.kiro/` and `power/plugin.json` during the build (shows a real block in the demo).

## Tasks: shape
Plan in waves so independent packages run in parallel: wave 1 schema + fixtures; wave 2 collector, ward, compiler, reducer (parallel, each with PBT); wave 3 cli + medium-mcp; wave 4 viewer replay; wave 5 wards UI, live mode, power, exorcist agent; wave 6 accessibility, deploy, bundled replays.

## Non-goals
No accounts, no server storage, no uploading of logs, no LLM calls inside Poltergeist, no claims of sandbox-grade security, no Windows-specific work.
