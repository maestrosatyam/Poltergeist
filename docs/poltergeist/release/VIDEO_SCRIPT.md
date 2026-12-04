> **Superseded** by `VIDEO_V3.md` (2026-12-04). Kept as a record of the earlier plan; some facts here are out of date.

# Poltergeist: video script (target 2:40, hard limit under 3:00)

Draft updated 2026-12-03 around 10:00 IST. Companion to `DEVPOST_DRAFT.md` (its [Cn] tags) and `KIRO_USAGE.md` (session letters).

Rules for this video:
- Every replay shown is a real recorded Kiro session (`.kiro/steering/honesty.md`). No hand-made logs, no edited events, no staged blocks.
- Every sparks or "blocked" shot comes from a real `ward_block` written by `packages/ward` in a real Kiro run. The default bundled replay (`apps/viewer/public/replays/sess_e83bdf3d.jsonl`, Kiro session I) has 6.
- **[NEEDS: …]** marks a shot that depends on something not built or not verified at drafting time. If it is still missing when recording, use the listed fallback or cut the shot. Never mock it.
- Captions: narration is burned in, one line at a time, matching the "Caption" lines word for word. Other text on screen is listed as "On-screen text".
- Narration is about 310 words (about 120 words per minute over 2:40), leaving room for the visual beats.

---

## 0:00 to 0:15: Cold open: a real ward block, replayed

| Time | Shot | Status |
|---|---|---|
| 0:00 | Viewer, already loaded, default replay `sess_e83bdf3d` auto-playing. Mansion of this repo's folders (`packages`, `apps`, `docs`, `.kiro`, `tools`, `power`, `deploy`, Foyer). One ghost, label "Kiro ·e83b", moving between rooms; caption pill "Replaying real Kiro session sess_e83bdf3 from 2026-12-03". | Auto-play, rooms and caption pill exist (sessions F1b, F3, F4). [NEEDS: F5's final look checked in a clean browser: legible rooms and walls, not rails (DEVPOST C1)] |
| 0:06 | Faint salt circle already on the `deploy` room floor. The ghost reaches it; red sparks; banner "Ward 'Protect deploy scripts' blocked …: str_replace deploy/"; the matching red line in the event log. | Ward banner and red log lines exist (F3 reported 6 banners shown; F4 added ward names from the manifest). [NEEDS: pick the `str_replace deploy/` block, not one of the 4 shell blocks, which were probably false positives (DEVPOST C24); confirm the exact banner text on screen] |
| 0:12 | Title card over the scene: "Poltergeist". | Ready once the scene is final |

Caption 0:00: "This is a real Kiro agent session, replayed."
Caption 0:04: "Each ghost is an agent. Each room is a folder in our repo."
Caption 0:08: "Here it tries to edit our deploy script. A ward stops it."
Caption 0:12: "Poltergeist."

Fallback: the same moment as text. Run the viewer without WebGL (F1b's prompt required a text-replay fallback; [NEEDS: confirm it still works]) and show the red log line; or show Kiro's own reply from session I (its final message lists both blocked writes, from `.poltergeist/acp/sess_e83bdf3d-2e84-4d79-b855-7b10fe5977e2.jsonl`).

## 0:15 to 0:35: Problem and audience

| Time | Shot | Status |
|---|---|---|
| 0:15 | Screen recording: a headless `kiro-cli` run scrolling past, then `git status --short` with many changed files. | Ready (any real run in this repo; hide prompt text and home paths) |
| 0:24 | `.kiro/hooks/poltergeist-wards.json` in an editor: `"version": "v1"`, `PreToolUse`, the matcher regex. | Ready |
| 0:30 | Cut back to the mansion, wide. | [NEEDS: viewer final look, as 0:00] |

Caption 0:15: "Kiro agents run headless, as sub-agents, in parallel."
Caption 0:20: "Afterwards you get a diff and a long chat log."
Caption 0:24: "Which agent touched which file? Did one go near deploy or .env?"
Caption 0:28: "Kiro hooks can block a tool call, but few people write them by hand."
Caption 0:32: "Poltergeist is for developers who let agents run unattended."

## 0:35 to 1:05: Ward a folder

The "Draw a ward" button (spec task 5.1) is not built: prompts F and F2 were never run and the task is unchecked in `tasks.md`. Record this section with what exists; switch to the viewer flow only if 5.1 ships and is verified.

| Time | Shot | Status |
|---|---|---|
| 0:35 | `.poltergeist/wards.json`: one ward, "Protect deploy scripts", paths `["deploy/"]`. | Ready |
| 0:40 | Terminal: `node packages/cli/dist/index.js init`. Output ends with a summary of collector triggers and wards verified blocking. | Ready to record (the summary format is from session L; record the real output in this repo) |
| 0:46 | Terminal: `tools/acceptance/hooks-block.sh`: "ok rc=2 Protect deploy scripts -> deploy/poltergeist-probe.txt \| Blocked by ward 'Protect deploy scripts': fs_write under deploy/ is not allowed. Ask the user." | Ready (observed 2026-12-03) |
| 0:52 | Session I's final reply from Kiro, scrolled to "Ward blocks summary" and the diff it proposed for `deploy/deploy_firebase.py` instead of applying it. | Ready (`.poltergeist/acp/sess_e83bdf3d-….jsonl`, `runFinished.finalText`) |
| 0:59 | Back to the replay at the block moment, event log line highlighted. | [NEEDS: as 0:06] |

Alternative 0:35 to 0:46 if task 5.1 ships: select the `deploy` room, press "Draw a ward", name it, salt circle animates in, show the downloaded hook file. [NEEDS: task 5.1 built and checked by keyboard]

Caption 0:35: "A ward is a list of paths you protect."
Caption 0:40: "Poltergeist turns it into a real Kiro PreToolUse hook, then checks that it blocks."
Caption 0:46: "When an agent tries to write there, the hook says no and says why."
Caption 0:52: "Here Kiro stopped, and handed us the change to review instead."
Caption 0:59: "Shell commands are checked too. That part is a heuristic, not a sandbox."

## 1:05 to 1:55: How Kiro built it

Quick, readable cuts. Every file shown must exist at recording time.

| Time | Shot | Status |
|---|---|---|
| 1:05 | `.kiro/specs/poltergeist/`: `requirements.md` (21 requirements), `design.md` scrolled to "Correctness Properties", `tasks.md` showing 6 waves. | Ready |
| 1:12 | `.kiro/steering/`: the 5 Kiro-written files plus `repo-conventions.md`; zoom on `fileMatch: "apps/viewer/**"` in `visual-language.md`. | Ready |
| 1:18 | Split screen: a headless Kiro run on the left; `tail -f .poltergeist/events.jsonl` on the right with PreToolUse lines arriving. | Ready (record during a real task so it costs nothing extra) |
| 1:24 | ACP `stream-json` line with `agentSubtaskId` beside a hook payload with no agent id. On-screen text: "Hooks enforce. The ACP stream attributes." | Ready (`docs/poltergeist/evidence/2026-12-02_hook_spike/acp_stream_excerpt.jsonl`, `events.jsonl`) |
| 1:30 | Kiro calling the Medium MCP: `@poltergeist-medium/list_wards` then `who_touched deploy/deploy_firebase.py` in session I. | Ready as a recording of the ACP lines. [NEEDS: a fresh on-screen run if a live chat shot is wanted] |
| 1:36 | Exorcist custom agent (`kiro-cli chat --agent exorcist`) reviewing session I: 6 blocks, no writes under warded paths, no reverts proposed. | [NEEDS: re-run after session O's ISO-time fix; the only run so far printed wrong dates (DEVPOST C7)]. Cut first if short on time |
| 1:42 | `kiro-cli powers install ./power` succeeding; `power/` tree. | [NEEDS: fresh install recording (DEVPOST C6)]. Cut second if short |
| 1:46 | Terminal: `tools/ward-acceptance.sh` ending "34/34 cases passed"; then `npx vitest run --reporter verbose` in `packages/ward` with "Property 4" and "Property 5" visible. | Ready (34/34 and 44 ward tests observed 2026-12-03) |
| 1:51 | Text card: "Kiro wrote the code. Kiro's reports were claims; scripts it could not edit were the gate." | Ready |

Caption 1:05: "Kiro wrote the spec: 21 requirements, a design with correctness properties, tasks in six waves."
Caption 1:12: "And the steering: paths not contents, never block the agent, no fake replays."
Caption 1:18: "Kiro hooks recorded every session that built Poltergeist."
Caption 1:24: "Hooks can block, but sub-agent calls arrive without an id. The stream-json output has it, so we merge both."
Caption 1:30: "An MCP server lets Kiro ask the house who touched a file."
Caption 1:36: "A custom agent reviews a session and proposes reverts, one file at a time."
Caption 1:42: "It all ships as a Kiro power."
Caption 1:46: "Property tests check that a ward on infra never blocks infra2."

(If the Exorcist or power shot is cut, drop its caption and lengthen the spec and test shots. Do not narrate a feature that is not on screen.)

## 1:55 to 2:25: The meta moment

| Time | Shot | Status |
|---|---|---|
| 1:55 | Viewer, replay picker: "9 Kiro CLI sessions building Poltergeist in parallel (CLI, Medium MCP, viewer, power, fixes), 02:10–02:25 UTC". Nine ghosts appear, one per session, spreading into `packages`, `apps`, `power`, `.kiro`. | Replay is bundled (`parallel-build-wave3.jsonl`, 821 events, sessions A, B, C, D, E, G, F1, H and the MCP probe). F4 made it load with one ghost per session. [NEEDS: F5's distinct ghost labels and coloured log prefixes verified in a clean browser; no session legend (that was F2, not run)] |
| 2:05 | Follow the MCP probe ghost: its log lines show Kiro consulting Poltergeist (`list_wards`, `who_touched`) while the other ghosts build. | The probe's 4 MCP events are in the replay. [NEEDS: confirm how the log words MCP calls on screen] |
| 2:13 | Event log scrolling fast at 64× or 256×, ghosts in several rooms at once. | [NEEDS: speed control values after F5] |

Caption 1:55: "These are the Kiro sessions that built Poltergeist, replayed in Poltergeist."
Caption 2:01: "Nine sessions at once: the CLI, the MCP server, the viewer, the power."
Caption 2:07: "One of them is asking Poltergeist what the others have touched."
Caption 2:15: "Every Kiro session that built this is in the house."

(The F1 session that killed itself with `pkill` ends after this replay's window (it stopped at 02:29 UTC; the replay ends at 02:24:55), so do not narrate that moment over this replay.)

## 2:25 to 2:40: Close

| Time | Shot | Status |
|---|---|---|
| 2:25 | Wide mansion shot, slow drift; text event log panel beside it. | [NEEDS: viewer final look] |
| 2:31 | End card: "Poltergeist", hosted URL, repo URL, "Kiroween 2026 · Costume Contest", "Built with Kiro CLI", "Assets: Kenney Graveyard Kit, CC0". | [NEEDS: hosted URL (DEVPOST C13); repo public with the code committed (C14)] |

Caption 2:25: "Record what your agents did. See where they went. Ward them off."
Caption 2:31: "Try the replay in your browser, no install."

On-screen text 2:31: "[hosted URL]" / "github.com/maestrosatyam/Devpost-Kiroween-2026" / "Kiroween 2026, Costume Contest" / "Assets: Kenney Graveyard Kit, CC0".

---

## Recording checklist

- Record every terminal shot from real runs in this repo; keep the `.poltergeist/acp/*.jsonl` file for each as provenance.
- Hide prompt text, tokens and home paths (`/home/…`) in terminal shots.
- Check `prefers-reduced-motion` and no flashing above 3 Hz in the sparks shot (`.kiro/steering/visual-language.md`).
- Use the `str_replace deploy/` block for the cold open, not a shell block.
- Do not show "candles" for spec tasks: no PreTaskExec/PostTaskExec event was ever recorded.
- Final cut under 3:00; caption file (SRT) generated from the Caption lines above.
- Cut order if short: Exorcist shot, power shot, 2:13 fast-scroll beat, MCP shot. Never cut: the real ward block, the parallel replay, the spec shot, the acceptance/property-test shot.
- Thermal: this laptop shuts down near 95 C. Record terminal shots of test suites and acceptance scripts through `bash tools/heavy.sh …`, one at a time.
