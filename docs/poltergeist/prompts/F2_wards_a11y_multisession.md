Build on the current apps/viewer. Thermal rule (.kiro/steering/thermal.md): builds, e2e and screenshot scripts go through `bash tools/heavy.sh <cmd>`, one at a time; never kill processes by name pattern (a hook blocks it): stop servers by PID file. You can view images: verify every UI change in screenshots you open yourself (tools/visual-check/shot.mjs) and log iterations in apps/viewer/e2e/VISUAL_LOG.md. Multi-session basics (one ghost per session, labels, parallel replay loading) were done by the previous session; keep them working and add only the legend/follow/speed items below.

## First, three visible problems in the current build (screenshots: apps/viewer/e2e/shots/parallel_replay.png and first_ward_block.png — open them):
A. The mansion occupies a small part of a mostly black canvas. Frame it so it fills ~70-80% of the 3D area at load and is clearly lit (raise ambient/hemisphere fill and room light pools; keep the night mood; mean canvas luminance target 0.15-0.35, measured in the e2e).
B. Room labels are stacked in a diagonal pile (apps, packages, docs, .kiro, tools, power, deploy overlap). Implement real screen-space de-collision every frame (sort by priority = touched files, greedy place, offset vertically, hide labels that cannot fit and show them on hover/focus). Assert in e2e that no two visible label rectangles intersect.
C. Self-protection blocks are shown as "Ward 'Protect deploy scripts' blocked …: .kiro/hooks". Blocks on .kiro/hooks/ or .poltergeist/wards.json are Poltergeist self-protection, not the user's ward: label them "Self-protection blocked Kiro ·77e2: <tool> .kiro/hooks" and draw the circle on the .kiro room. Only paths inside a user ward's paths use that ward's name.

Implement task 5.1 (Draw a Ward UI) and task 6.1 (accessibility pass) in apps/viewer only, building on the existing viewer (read apps/viewer/src first; keep its structure). Requirements 21 and 17; design.md "Viewer Scene Graph", "Watch Server API".

Draw a ward (the product's primary action, must feel effortless):
- Rooms are selectable by click and by keyboard (a room list in the side panel with checkboxes mirrors the 3D selection). Selected rooms get a pale yellow outline.
- A "Draw a ward" button is always visible in the control bar. It opens an accessible <dialog> (focus trapped, Esc closes, labelled) asking for a ward name (default suggestion from the room names) and listing the selected paths.
- On confirm: the salt circle animates in on each warded room floor (a white ring drawn clockwise over ~0.8 s, faint rune glyphs, gentle glow; instant under prefers-reduced-motion).
- Live mode (page served by `poltergeist watch`, detected by GET /api/health or the presence of window.__POLTERGEIST_LIVE__ set by the server): POST /api/wards with JSON { name, paths } and header X-Poltergeist-Token taken from a <meta name="poltergeist-token"> the server injects. On success show "Ward drawn. Agents can no longer write to <paths>." On failure show a ghost-voice error that says what to do next.
- Hosted replay mode (no server): build wards.json and the Kiro hook file in the browser with compileAllWards from @poltergeist/compiler (ward ids are generated slugs ^[a-z0-9-]{1,40}$), offer both as downloads, and show three copy-paste install steps (save to .poltergeist/wards.json and .kiro/hooks/poltergeist-wards.json, or run `npx poltergeist init`). Copy buttons work by keyboard.
- A "Try it" nudge for first-time visitors: after the bundled replay finishes, a small ghost tooltip points at the Draw a ward button ("Don't want ghosts in infra/? Draw a ward."). Dismissible, shown once (localStorage).

Accessibility (6.1): everything in Requirement 17. Run axe-core against the built page (add `axe-core` usage through a vitest + jsdom test or a small script using the already-installed packages; if axe-core is not installed, write the checks you can without new dependencies and list what remains). No flashing above 3 Hz. At <= 360 px the 3D canvas is hidden and the event log is the main view; the Draw a ward flow still works there via the room list.

Done check: cd apps/viewer && npx vitest run && npx tsc --noEmit -p . && npx vite build. Paste output. Touch only apps/viewer and the 5.1/6.1 checkboxes in tasks.md. Do not run npm install; if you truly need a dependency (e.g. axe-core), stop and name it.

## Also: multi-session replays (parallel Kiro sessions)
We will bundle a second real replay, `parallel-build-wave3.jsonl` (821 events from 9 Kiro sessions that ran in parallel while building Poltergeist, 02:10–02:25Z on 2026-12-03). Make the viewer handle it well:
- One ghost per (session, agent); colour by session; label "<short session id> · <task hint>" where the task hint is the most-written top-level folder of that session so far (e.g. "packages/cli"). Up to 12 ghosts must stay readable (labels de-collide; hide labels of idle ghosts after 10 s idle, show on hover/focus).
- A session legend in the side panel (colour swatch, short id, event count, active/idle), clickable to follow that ghost.
- Auto speed must fit long replays into ~60 s; the speed control offers 1×, 4×, 16×, 64×, 256×.
- Performance: 821 events with 9 ghosts must stay smooth (cap per-frame work; reuse trail geometry).
- Manifest entries may have `sessions: string[]` instead of `session`; the replay picker shows the description and "9 parallel sessions".
Add e2e coverage: load the multi-session replay (we adds it to public/replays before your run; if absent, generate a test fixture under e2e/fixtures from the hook-spike fixture with 3 synthetic session ids — fixture only, never bundled) and assert ghosts >= 3.
