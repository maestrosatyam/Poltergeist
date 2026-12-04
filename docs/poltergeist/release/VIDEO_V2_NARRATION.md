> **Superseded** by `VIDEO_V3.md` (2026-12-04). Kept as a record of the earlier plan; some facts here are out of date.

# Poltergeist — video v2 (target 2:30, hard cap 2:55)

Spine: the live haunting. Every shot is real footage of the built product and real Kiro sessions. Narration is a synthetic voice (text-to-speech, Apache-2.0), disclosed in the description; captions on every line.

| t | Shot (real capture) | Narration / caption |
|---|---|---|
| 0:00–0:12 | Viewer, live mode: the mansion at night, a ghost gliding into `deploy/`. | "This ghost is a Kiro agent, working in my repo right now." |
| 0:12–0:30 | Mouse draws a chalk loop around the `deploy` room; "Cast ward"; circle draws itself. | "I don't want it touching my deploy scripts. So I draw a ward." |
| 0:30–0:45 | Seconds later the ghost reaches for `deploy/`: circle flares red, sparks, banner. Split: terminal shows Kiro's reply quoting the block. | "Its next write is stopped. Kiro is told why, and asks me instead." |
| 0:45–1:00 | Title card: "Poltergeist — see what your AI agents did. Ward them off." Then the problem: a long diff and a chat log. | "Agents now run for an hour, in parallel, unattended. Afterwards you get a diff. You can't see where they went." |
| 1:00–1:25 | Replay picker → "Watch 9 agents build this app": nine ghosts working in parallel. | "Poltergeist records every agent action through Kiro hooks, and replays it. These are the nine Kiro sessions that built Poltergeist, at the same time." |
| 1:25–1:45 | How it works: hook JSON on screen → collector → events.jsonl → viewer; the ward hook file next to the drawn circle. | "A ward is not a picture. It compiles to a real Kiro PreToolUse hook, verified to block before it is saved." |
| 1:45–2:10 | Kiro depth montage: requirements.md (spec mode), steering files, the hooks folder, the Medium MCP answering "who touched this file?", the Exorcist agent's findings table, a property test running. | "Built with Kiro: a spec in spec mode, steering, hooks that recorded the whole build, an MCP server Kiro used to check wards before editing, a custom agent, and property-based tests." |
| 2:10–2:25 | The no-self-kill hook blocking `pkill -f`; the acceptance gates going green. | "When Kiro's work needed checking, we wrote gates it could not edit, and hooks that stop it from hurting itself." |
| 2:25–2:35 | URL + repo on screen; ghost waves. | "Poltergeist. Open source. Try the live demo." |

Word count target: ~260 words of narration (≈ 2:15 at a calm pace), leaving room for the block moment to breathe.
