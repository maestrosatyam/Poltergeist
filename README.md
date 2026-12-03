# Poltergeist

Your AI agents are the ghosts in your codebase. Poltergeist records every tool call a Kiro agent makes in your repo (through Kiro hooks) and shows it as a haunted mansion: each top-level folder is a room and each Kiro session is a ghost. Draw a salt circle around a room and Poltergeist turns it into a real Kiro PreToolUse hook. The hook blocks the agent's next write under that path (exit 2) and tells it why, so the agent asks you instead. Run it live next to a Kiro session, or replay a recorded one. The bundled replays are real Kiro sessions from building Poltergeist itself.

Kiroween 2026 entry (Costume Contest). Licence: MIT.

## Try it in 60 seconds (hosted, nothing to install)

Open **HOSTED_URL_TBD**.

What you will see: a real recorded Kiro CLI session (`sess_e83bdf3d`, 2026-12-03) starts playing by itself in an isometric haunted mansion (an SVG view). The rooms are this repo's top-level folders; the repo root is the "Foyer". The ghost labelled "Kiro ·77e2" is the agent. A ward called "Protect deploy scripts" guards `deploy/`.

What to click:

1. **"Watch it try to edit deploy/ →"** on the welcome card. Playback jumps to the moment Kiro tried a `str_replace` on `deploy/deploy_firebase.py`. The salt circle flares, a red banner names the ward, and the event log shows the block in plain English. Kiro read the reason, stopped, and put the change in its reply for a human to review.
2. **"Watch 9 agents build this app"**. This plays 9 Kiro sessions that built Poltergeist in parallel (2026-12-03, 02:10 to 02:25 UTC, 821 events).
3. **Rooms panel → tick a room → "Draw a ward"**. The hosted site has no server, so it gives you the two files to install: `wards.json` and the Kiro hook file `poltergeist-wards.json`, as downloads or with copy buttons. They come from the same compiler the CLI uses.
4. **Legend** shows only the symbols that occur in the replay you are watching. **View → 3D view (beta)** switches to a Three.js view, which is heavy on machines without a GPU. **Drop a log** opens your own `.jsonl` file.

About the default replay: it is the raw history, not an edited one. 2 of its 6 blocks were correct: the `deploy/` edit and a write to `.kiro/hooks/`. The ward always protects its own hook files. The other 4 were false positives of the ward as it was then, on read-only shell commands (`find .kiro/hooks …`, `ls .kiro/hooks/`, `cat .poltergeist/wards.json | grep …`, `find . -name LATENCY.md`). Read-only commands like these are now allowed, and `tools/ward-acceptance.sh` checks this.

## Live haunting on your machine

Linux, Node 22, and Kiro CLI 3.8.1 on your PATH. From a clone of this repo:

```bash
npm ci
npm run build
node packages/cli/dist/index.js init      # writes .kiro/hooks/ (collector + wards) and self-tests every ward
node packages/cli/dist/index.js watch     # serves the viewer at http://127.0.0.1:7777 in live mode
```

Open the printed URL. In a second terminal, start a Kiro session through Poltergeist:

```bash
node packages/cli/dist/index.js run -- chat --trust-all-tools "Add a one-line summary print to deploy/deploy_firebase.py"
```

`run` adds `--v3 --trust-workspace --output-format stream-json` if they are missing (workspace hooks only fire headless with those flags) and tees Kiro's ACP stream into `.poltergeist/`. We used this form for session I, the default replay.

While it runs:

- Ghosts move as events arrive over the WebSocket. The "Live · connected" pill shows the connection state.
- **Drag a chalk loop** around a room, or use the Rooms panel and "Draw a ward", then "Cast ward". The viewer POSTs to `/api/wards`. The server adds the ward to `.poltergeist/wards.json`, pipes a synthetic write through the ward hook in a temporary copy, and keeps the ward only if that write is blocked (exit 2). Kiro loads hooks when a session starts, so `init` installs one stable ward hook (`…/ward/dist/bin.js --all`) that reads `wards.json` on every tool call: a ward you draw mid-run applies to the agent that is already running.
- From then on, a write under that path is blocked (exit 2) with a reason the agent can act on, for example "Blocked by ward 'Protect deploy scripts': fs_write under deploy/ is not allowed. Ask the user." The block shows up as a ward event, a banner and sparks.

Check the setup at any time:

```bash
node packages/cli/dist/index.js doctor    # kiro-cli present, hook versions, collector appends one line, every ward blocks, wards.json tracked
node packages/cli/dist/index.js sessions  # sessions in .poltergeist/events.jsonl
node packages/cli/dist/index.js export <session-id>   # write a replay file for the viewer
```

`watch` listens on 127.0.0.1 only. The WebSocket needs a per-run token and a matching Origin and Host.

## Use it in your own project

Poltergeist is not on npm yet. Pack it from a built clone and install the tarballs into your project:

```bash
# in the Poltergeist clone, after npm ci && npm run build
mkdir -p /tmp/poltergeist-tgz
for d in packages/*/ apps/viewer/; do (cd "$d" && npm pack --pack-destination /tmp/poltergeist-tgz); done

# in your project (a git repo)
npm install /tmp/poltergeist-tgz/*.tgz
npx poltergeist init && npx poltergeist doctor
npx poltergeist watch
```

`tools/acceptance/pack-install.sh` runs exactly this in a fresh project in /tmp, with no link back to the clone. It checks `init`, `doctor`, that the generated ward hook blocks a write under a warded path (exit 2) and allows one outside it, that the collector appends an event, and that `watch` serves the viewer. The generated hooks run `node node_modules/@poltergeist/collector/dist/index.js …` and `node node_modules/@poltergeist/ward/dist/bin.js --all` from your workspace root.

**Kiro power.** `power/` bundles the Medium MCP server, a steering file ("call `list_wards` before editing; if a ward covers the path, stop and ask") and an `init` skill. Its `mcp.json` starts `node packages/medium-mcp/dist/cli.js`, a path relative to the repo, so it only works inside a repo that contains the built packages, such as this one. Powers cannot ship hooks; `init` installs them. Install it with `kiro-cli powers install ./power`.

**Medium MCP server** is already registered for this workspace in `.kiro/settings/mcp.json`. Tools: `who_touched`, `session_summary`, `list_blocks`, `list_wards`, `add_ward`.

**Exorcist** is a Kiro custom agent (`.kiro/agents/exorcist.json`). Run `kiro-cli chat --agent exorcist`, then `Review session <id>`. It lists the blocks, checks who touched each path, and proposes one revert per file. It applies nothing until you type "yes, revert <path>".

## How it works

```
Kiro session ──hooks (11 triggers)──▶ collector ──append──▶ .poltergeist/events.jsonl ──▶ viewer (replay file or live WebSocket)
      │                                                                                       │
      └──PreToolUse (writes, edits, deletes, shell)──▶ ward hook ◀──compiled from── wards.json ◀── salt circle you draw
                                                       exit 2 = block, stderr = reason for the agent
```

- **Collector** (`packages/collector`): reads each hook payload and appends one normalised line: tool, op, repo-relative paths, session, agent, success. It stores no file contents and always exits 0.
- **Ward** (`packages/ward`): matches write tools by path segment (`infra2/` is not inside `infra/`) and shell commands by a tokenising heuristic. It always protects `.kiro/hooks/` and `.poltergeist/wards.json`, so an agent cannot disarm its own guardrail. Bad input, a corrupt `wards.json` or an unknown ward id all block rather than allow.
- **Compiler** (`packages/compiler`): turns wards into a `"version": "v1"` Kiro hook file. The CLI, the watch server, the MCP `add_ward` tool and the hosted viewer all use it. `selfTestWardHook` refuses a ward that does not block.
- **Reducer** (`packages/reducer`): a pure fold from events to "house state at time t". It also merges hook events with ACP events, which tag sub-agents.
- **Viewer** (`apps/viewer`): Vite + TypeScript. The default view is an isometric SVG renderer with sprites baked from the Kenney Graveyard Kit (CC0); the 3D Three.js view is a beta option.

## Built with Kiro: features and evidence

| Kiro feature | What we did | Evidence |
|---|---|---|
| Spec mode | One Feature spec (23 requirements, 8 correctness properties, 7 task groups). Kiro wrote it in CLI spec mode on 2026-12-02 and extended it in spec mode on 2026-12-03 (Requirements 22 to 23, task group 7) | `.kiro/specs/poltergeist/`, `docs/poltergeist/release/KIRO_USAGE.md` |
| Steering | 7 files: 5 written by Kiro in the first spec run, plus `repo-conventions.md` and `thermal.md` from the human side | `.kiro/steering/` |
| Hooks (dogfooded) | Kiro hooks recorded the whole build: 9,674 log lines, 72 Kiro sessions in this repo. A ward on `deploy/` blocked real Kiro edits during the build. A guard hook blocks pattern-based `pkill`/`xargs kill`, which had killed two Kiro sessions | `.kiro/hooks/`, `tools/hooks/no-self-kill.mjs`, `docs/poltergeist/evidence/` |
| Hooks (product) | `init`, `watch`, `add_ward` and the viewer generate PreToolUse ward hooks and self-test them | `packages/compiler`, `packages/cli/src/init.ts`, `packages/cli/src/watch.ts` |
| MCP | Medium server. Kiro called it 16 times in 5 real sessions, for example `list_wards` before editing | `packages/medium-mcp`, `.kiro/settings/mcp.json` |
| Custom agent | Exorcist reviews a session through Medium; it ran once on the default replay's session | `.kiro/agents/exorcist.json` |
| Powers | Medium + steering + skill, packaged as a power | `power/` |
| Sub-agents and ACP | Spec workflow sub-agents are attributed via `agentSubtaskId` in the ACP stream, because hook payloads carry no agent field; per-turn credits are read from `meteringUsage` | `packages/schema`, `packages/cli/src/run.ts` |
| Property-based tests | fast-check properties for the normaliser, ward matching, compiler, reducer and treemap | `packages/*/src/index.test.ts`, `apps/viewer/src/lib/treemap*.test.ts` |

Every Kiro session, its prompt and its credits: `docs/poltergeist/release/KIRO_USAGE.md` and `docs/poltergeist/prompts/00_INDEX.md`. we () coordinated, reviewed, and wrote the acceptance gates and tooling in `tools/`. Its few edits outside `tools/` are listed in the commit history.

## Limits

- **The shell ward is a heuristic, not a sandbox.** It tokenises commands; it does not expand globs or variables, and it does not follow subshells.
- **One Node process per hook.** The collector's p95 is 198 ms and the ward's is 206 ms, against 155 ms for bare `node -e 0` on the same machine (`packages/collector/LATENCY.md`).
- **Tested only on Linux with Kiro CLI 3.8.1, headless.** IDE hook payloads have not been observed.
- **New hook files need a new session.** Kiro loads hook files when a session starts, so Poltergeist never writes a hook per ward. The one stable ward hook reads `wards.json` on every call. We observed this on 2026-12-03 (`tools/video/capture-live-haunting.mjs`, evidence in `docs/poltergeist/evidence/2026-12-03_live_haunting/`): a ward cast 24 s into a running Kiro session, before its first edit, blocked that session's `str_replace` on `deploy/deploy_firebase.py`, and the file was unchanged.
- **Kiro's spec-task hooks never fired.** The collector registers PreTaskExec/PostTaskExec, but they never fired, so the viewer has no "spec task" symbol.
- **Not published to npm.** Install from packed tarballs; see "Use it in your own project" above.

## Layout

- `packages/`: schema, collector, ward, compiler, reducer, cli, medium-mcp
- `apps/viewer`: the haunted-mansion viewer (replay and live)
- `power/`: Poltergeist as a Kiro power
- `.kiro/`: the spec, steering, hooks and agent used to build it
- `tools/`: review tooling and acceptance gates (not product code); `tools/acceptance/release-check.sh` runs everything from a fresh copy
- `docs/poltergeist/`: prompts, evidence and release notes

History: this repository first held an earlier attempt (HearthCue), archived at tag `archive/hearthcue`.

## Licence

MIT (see `LICENSE`). 3D models and the sprites baked from them: Kenney Graveyard Kit, CC0.
