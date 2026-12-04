> **History.** This was the day-1 plan (2026-12-02), kept as written, so its "PLAN ONLY" status, its ~39-credit budget and ideas such as candles for spec tasks are out of date.
> For what was actually built, see `README.md` and `docs/poltergeist/release/DEVPOST_DRAFT.md`.
> Actual spend: about 791 credits metered across 86 Kiro sessions (`docs/poltergeist/release/KIRO_USAGE.md`).

# Poltergeist — build plan (draft 2026-12-02)

Status: PLAN ONLY. Nothing below is built. "Verified" means observed today; everything else is a plan.

## One line
Your AI agents are the ghosts in your codebase. Poltergeist shows you where they went, and lets you ward them off.

## The problem (who, what hurts)
Kiro now runs agents headless, in parallel task waves, as subagents, in cloud sessions and in Crew. After a 40-minute run you get a diff and a scroll of chat. You cannot see which agent touched which file, where it thrashed, what a hook blocked, or whether it wandered into `infra/` or `.env`. Guardrails exist (Pre Tool Use hooks can block or rewrite a tool call) but writing them is JSON-and-regex work almost nobody does.
Audience: developers and teams running Kiro agents unattended, and reviewers of agent-made PRs.

## What a judge sees in the first 15 seconds (hosted URL, no install)
A moonlit, fogged low-poly mansion. Each room is a folder of a real repo. Ghosts (one per agent/subagent, named) drift room to room in a replay of a real recorded Kiro session: reads leave a faint glow, writes leave ectoplasm on the file, completed spec tasks light candles in the hall, a failing test makes the room's furniture rattle. One ghost reaches `infra/`, hits a salt circle, sparks fly, a caption reads "Blocked: write to infra/prod.tf (ward: Protect infra)". A timeline at the bottom scrubs the whole session.
"Scare me, then make it easy": one obvious button — **Draw a ward**.

## Spooky element → real function (the Costume Contest argument)
| Spooky | Real thing |
|---|---|
| Room | Folder (treemap-sized by file count) |
| Ghost (name, colour) | Agent / subagent / session |
| Glow trail | Read tool calls |
| Ectoplasm on an object | Write/edit tool calls (click → diff) |
| Rattling furniture (poltergeist) | Shell command that exited non-zero / failing test |
| Candles in the great hall | Spec tasks (Pre/Post Task Execution) |
| Salt circle (drawn by you) | Generated Pre Tool Use hook that blocks writes under that path |
| Sparks at a circle | That hook firing and blocking a call (logged) |
| Tombstone in the garden | File deleted by an agent |
| Séance (ask the house) | "Medium" MCP tool: Kiro queries the activity log |
| Exorcist | Custom agent that reviews a session and reverts flagged changes |

## Verified today (see evidence/2026-12-02_hook_spike/)
- Kiro CLI 3.8.1 V3 headless fires workspace hooks when run with `--v3 --trust-workspace`: SessionStart, UserPromptSubmit, Pre/PostToolUse, PostFileCreate, PostFileSave, SubagentStop, Stop. Hook file needs `"version": "v1"`.
- A Pre Tool Use ward (exit 2 + stderr) blocked `fs_write infra/prod.tf`; the agent read the reason and carried on.
- Payloads give paths: `fs_write {path,text}`, `str_replace {path,oldStr,newStr}`, `read_file {path}`, `execute_bash {command}`, file events `file_path`.
- Sub-agent tool calls reach hooks under the parent session with no agent tag; the `stream-json` ACP output tags them with `agentSubtaskId`.
- Shell commands bypass write wards unless the ward also inspects `execute_bash.command`.
- Cost of the spike: 0.0996 credits.
- From docs (not observed): powers cannot ship hooks; Crew has its own hooks in `~/.kiro/crew/hooks.json` and a gateway WebSocket with `tool_call`/`subagent_done`/`task_update` events; PBT is IDE-only; IDE runs on Linux.

## Architecture
Two event sources, one schema:
- **Hooks** (IDE + CLI V3): everywhere, and the only way to *enforce* wards. Sub-agent attribution by bracketing (`invoke_sub_agent` … `SubagentStop`); parallel sub-agents in the IDE may be ambiguous — shown as "unattributed" rather than guessed.
- **ACP stream** (`kiro-cli chat --output-format stream-json`): exact per-sub-agent attribution via `agentSubtaskId`, plus credits per turn. `poltergeist run -- <kiro args>` wraps a headless run and tees the stream into the log.
- **Crew gateway** (stretch, only if verified): subscribe to its WebSocket events.

1. **Collector** (`poltergeist-hook`, tiny Node script, no deps). Registered as command hooks on every trigger available on the surface. Reads the hook event JSON from stdin, appends one normalised line to `.poltergeist/events.jsonl`, exits 0 fast. Never blocks. Installed by `npx poltergeist init` (powers cannot ship hooks).
2. **Wards** (`poltergeist-ward`): the Pre Tool Use command used by generated ward hooks. Matches write tools by path and `execute_bash` by a documented heuristic (warded path appears in the command). Logs every decision; blocks with exit 2 and a reason the agent can act on.
3. **Ward compiler** (pure function, the PBT target): circle drawn over rooms → set of path globs → hook JSON. Property: the compiled matcher matches exactly the files inside the circle and nothing outside it.
4. **Event reducer** (pure, PBT target): events → house state at time t. Property: folding the log in any chunking / replaying to t gives identical state; unknown event types never crash.
5. **Viewer** (Vite + TypeScript + Three.js, Kenney CC0 assets, fog, bloom). Modes: *Replay* (load a `.jsonl` — bundled real sessions on the hosted site, or drop your own) and *Live* (local only: `npx poltergeist watch` serves the viewer and tails the log over a WebSocket).
6. **Medium MCP server** (stdio): tools `who_touched(path)`, `session_summary(session_id)`, `list_blocks()`, `wards_list/add`.
7. **Power** packaging: Medium MCP + steering ("before editing warded paths, call Medium") + a skill that runs `poltergeist init`; installable with `kiro-cli powers install <path>`. Hooks are installed by `init`, not by the power (docs: powers cannot ship hooks).
8. **Exorcist** custom agent in `.kiro/agents/`.
9. Hosting: static viewer on Firebase Hosting (already working for this team). No server, no accounts.

## Kiro usage map (what we will actually exercise, and where)
| Feature | Surface | Use |
|---|---|---|
| Spec mode (requirements → design → tasks) | IDE (+ CLI V3 `--mode spec`) | Whole product spec; tasks executed in waves |
| Property-based testing ("Correctness") | IDE only | Ward compiler + event reducer properties |
| Steering | all | Event schema contract, "never block in the collector", visual language, accessibility |
| Hooks (dogfooded) | IDE + CLI V3 | Poltergeist records its own build from hour 1; this log becomes the demo replay |
| Hooks (product) | IDE + CLI V3 | Collector on every trigger; generated ward hooks |
| MCP | IDE + CLI | Medium server, used by Kiro while building the later parts |
| Custom agents | IDE + CLI | Exorcist; a "Set dresser" agent for asset placement |
| Powers | IDE + CLI V3 | Ship Poltergeist as a power |
| Crew | TBD | Only if verified that Crew emits hook events; otherwise state "not used" |

our role (per AGENTS.md): review, verification, art direction, demo/video script, write-up. Kiro writes the product code.

## Schedule (IST; official cutoff Dec 5 03:30 IST; team target Dec 4 20:00 IST)
- **Dec 2 (today), next 3 h — gates.** ~~CLI hook payloads, ward blocking~~ (done). Owner opens Kiro IDE (installed) and logs in; repeat the spike there. This repo reset for Poltergeist (done); bootstrap logger hook installed from the first minute, so every Kiro session that builds Poltergeist is recorded (this becomes the demo replay).
- **Dec 2 evening.** Kiro IDE: spec (requirements/design/tasks) from `KIRO_SPEC_PROMPT.md`; steering. Kiro implements collector, ward, reducer, ward compiler + PBT.
- **Dec 3 morning.** Viewer v1: rooms from repo tree, ghosts from replayed log, timeline. Download Kenney kits (owner OK needed), art pass.
- **Dec 3 afternoon/evening.** Wards UI (draw circle → hook file), Medium MCP, power packaging, Exorcist agent. Record 2–3 real Kiro sessions as replays (one with a parallel task wave, one where a ward blocks).
- **Dec 4 morning.** Polish, accessibility (keyboard timeline, reduced motion, text event log as the non-visual equivalent), deploy, clean-browser test, a phone check.
- **Dec 4 afternoon.** Video (<3 min), write-up with counted Kiro artefacts, Devpost form, social/blog bonuses. Submit by 20:00 IST.

Cut order if late: Exorcist → Live mode → Crew → power packaging (keep MCP + hooks) → art polish. Never cut: real recorded session, wards actually blocking, PBT, video.

## Risks and gates
| Risk | Gate / fallback |
|---|---|
| Hook payloads differ in the IDE (CLI verified) | First IDE session runs the spike hook file; normaliser handles both |
| Shell bypasses wards | Ward inspects `execute_bash.command`; say plainly it is a heuristic, not a sandbox |
| Parallel sub-agents unattributable via hooks | Use ACP stream for CLI runs; mark IDE ones "unattributed" |
| Spec task events (PreTaskExec) payload unknown | Capture in the first spec run before designing candles around it |
| Hooks slow the agent | Collector is append-only, <20 ms; measure |
| Three.js art looks cheap | One art direction (Kenney low-poly + fog + moonlight + bloom); cut camera tricks, not mood |
| Kiro credits (credit form closed Dec 1) | Owner decides on a paid plan before the spec run |
| Crew may not run hooks | Do not claim Crew unless observed |
| Judges cannot install | Hosted replay mode needs nothing; Live mode is a bonus |

## Owner decisions (settled 2026-12-02)
1. Credits: current balance only — Kiro Free, 10.66/50 used, **~39 credits for the whole build** (resets 2027-01-01, after the deadline).
2. Repo: reuse this repo. HearthCue archived at tag `archive/hearthcue`; its files removed.
3. Builder: Kiro writes product code; we coordinates and verifies (AGENTS.md).
4. Downloads: approved. Kiro IDE 1.6.8 installed to `~/.local/opt/Kiro`. Kenney kits: the site refuses scripted downloads (403), so the owner downloads them in a normal browser.
5. Crew: cut (budget). Not claimed.

## Credit budget (39 credits; precedent: the whole HearthCue build used ~10 on `auto`)
| Wave | Model | Budget |
|---|---|---|
| Spec: requirements → design → tasks, steering (IDE) | auto (1×) | 3 |
| 1–2: schema, collector, ward, compiler, reducer + PBT | auto | 6 |
| 3: cli, medium-mcp | minimax-m2.5 (0.25×) | 2 |
| 4: viewer (Three.js, art) | main model (1.3×) | 8 |
| 5: wards UI, power, exorcist agent | auto | 5 |
| 6: accessibility, polish, bug fixes | auto / cheap | 4 |
| Demo replay session(s) | qwen3-coder-next (0.05×) | 1 |
| Reserve | — | 10 |
**Actuals (2026-12-02, from each run's metering events):** spike 0.10; a mistaken headless `/usage` (sent to the model) ~0.5 est.; requirements + steering (auto, spec mode) 2.90; requirement fixes + design + tasks (auto, spec mode) 8.02; Wave 1 schema (minimax-m2.5) 6.09; schema fix (qwen3-coder-next) 0.99. `/usage` after the design run: 22.04/50.
**Revised strategy:** `auto` and spec mode are far too expensive for this budget (long agent loops re-send the always-included steering and 1,259-line spec on every turn). All remaining implementation runs use `qwen3-coder-next` (0.05×) with narrow prompts naming exact files, parallel sessions on disjoint packages, and we verification between runs. A stronger model only if qwen fails a task twice.

Rules: every headless run goes through `tools/kiro-run.sh` (records credits); read `/usage` after each wave; if a wave passes 150% of its budget, stop and cut scope per the cut order. we verifies between waves so Kiro does not pay for rework.

## Category
Costume Contest ("spooky design elements that enhance your app's function"). Overall prizes are cross-category.
