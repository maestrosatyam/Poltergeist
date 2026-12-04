# Poltergeist: the film (v3; target 2:30, hard cap 2:55)

Supersedes `VIDEO_SCRIPT.md` and `VIDEO_V2_NARRATION.md`. Every shot is the real product and real Kiro sessions.
A human draws the ward and clicks "Allow this write once" on screen; nothing is scripted except the recording itself.
The voice is synthetic (text-to-speech, Apache-2.0), captioned, and disclosed in the YouTube description.

Recording: `bash tools/video/demo-haunt.sh` (live mode on a copy of this repo, a real headless Kiro session, then a
real resumed session after you approve), plus the hosted viewer for the replay shots. Screen 1920x1080, browser full screen.

| t | Shot | Narration (caption) |
|---|---|---|
| 0:00-0:10 | Black, then a terminal scrolling a long unattended Kiro run; cut to a 2,000-line diff. | "You left an AI agent working in your repo for an hour. Here is everything you get back: a diff." |
| 0:10-0:20 | Title over the mansion at night: "Poltergeist: see where your agents went. Ward them off." | "Poltergeist turns your repo into a haunted house, so you can see your agents, and stop them." |
| 0:20-0:40 | Live mode. A Kiro session is started with a task that ends in deploy/; while it reads the task, the owner drags a chalk loop around the deploy room, names the ward and casts it; the salt circle draws itself. | "Each room is a folder of my repo. I have just given a Kiro agent a task that ends in my deploy script. I don't want it touching deploys, so I draw a ward." |
| 0:40-0:55 | Kiro's ghost appears and moves through the rooms, its caption naming what it reads, heading for deploy. | "Here it comes. Each ghost is a Kiro session, live, through Kiro hooks." |
| 0:55-1:15 | The ghost reaches for deploy/: ring flares, sparks, it recoils; the caption card explains the block. Split: Kiro's terminal reply asking for approval. | "Its next edit is stopped before the file changes. It tries to approve itself, and to rewrite the ward. Both are blocked. So it asks me." |
| 1:15-1:30 | The human clicks "Allow this write once". Kiro's resumed session retries; the write goes through; the ward stays. | "I approve that one write. Only that one. The ward stays up." |
| 1:30-1:45 | Hosted site: "Watch 9 agents work in parallel": nine coloured ghosts, written files appearing as coffins and gravestones. | "Afterwards, replay any run. These are nine Kiro sessions that built this app at the same time." |
| 1:45-2:05 | How it works: the hook JSON, the collector line, the compiled ward hook beside the drawn circle; the self-test passing. | "A ward is not a drawing. It compiles to a real Kiro PreToolUse hook, tested to block before it is saved. It also judges shell commands, and protects its own files." |
| 2:05-2:25 | Kiro depth montage: requirements.md in spec mode, steering, the hooks folder, the Medium MCP answering "who touched this file?", the Exorcist agent, a property test, the power. | "Built with Kiro: a spec written in spec mode, steering, hooks that recorded the whole build, an MCP server, a custom agent, a power, and property-based tests." |
| 2:25-2:35 | URL and repo; the ghost waves. | "Poltergeist. Open source. Replay it in your browser, or run it next to your own agents." |

About 230 words of narration. Generate with `tools/video/narrate.py` after editing its lines to match this table.

## Audio and captions (generated 2026-12-04)

- `docs/poltergeist/release/video/narration/narration-timed.wav` (local, gitignored; 2:32): each line starts at its shot's
  time in the table above (0:00, 0:10, 0:20, 0:40, 0:55, 1:15, 1:30, 1:45, 2:05, 2:25). Record the screen following the
  table, then lay this track under it unchanged.
- `narration-timed.srt` (committed): captions with the same timing; upload it to YouTube as the subtitle track.
- Regenerate with `tools/video/narrate.py docs/poltergeist/release/video/narration`, then re-run the timing step
  (see our session notes) if lines change.

## Filming notes (review, 2026-12-04)

- The owner draws the ward and clicks "Allow this write once" on camera (1:15). The bundled replay's approval was given by us as a stand-in; the film should show a real person approving.
- The 9-agent shot (1:30): in some frames two ghosts in neighbouring rooms overlap; pick a take where they don't.
- Record the hosted shots in a fresh browser profile (or clear the site's data): the viewer remembers `poltergeist-onboarding-seen`, and the welcome card with "Watch it try to edit deploy/" only shows the first time.
