Visual iteration on apps/viewer (only). You CAN view images: you have opened PNG files with your read tool before. This task is judged by how the screenshots look, not by tests alone. The last pass claimed fixes that the screenshots do not show, and its e2e checked for "load_resource" while the visible noise was "tool_load". Do not repeat that: every e2e assertion must be one that would have FAILED on the build you start from (run it first and confirm it fails).

Current state (open /tmp/polt-shots4/3-playing-8s.png, /tmp/polt-shots4/zoom.png, /tmp/polt-shots4p/3-playing-8s.png):
- Room borders still render as long, thin, parallel rails ("tracks"): the mansion reads as a cage/rail yard.
- Scene is now too dark: most of the canvas is near-black; rooms are barely distinguishable.
- Ghost label still shows the full session id ("sess_e83bdf3…7b10fe5977e2"); in the parallel replay labels overlap room labels.
- "main used tool_load" still appears in the log by default.
- Parallel replay: every log entry says "main", so 9 sessions are indistinguishable.

Target look (a judge should say "haunted mansion" within 2 seconds): a compact, readable dollhouse-style cutaway seen from a 3/4 angle — dark stone floors per room separated by short, chunky stone walls (Kenney stone-wall / brick-wall segments at native scale, never stretched; wall height ~1 unit; corner pillars), each room lit by its own warm pool of light (lantern/candle point light), a garden ring with pines, gravestones and pumpkins, a big soft moon in a gradient night sky, light fog at the edges, glowing translucent ghosts with soft halos, white salt circles that flare red on a block. Contrast: rooms clearly visible against the background; text always readable.

Loop (mandatory, at least 4 iterations, keep notes in apps/viewer/e2e/VISUAL_LOG.md):
1. npx vite build; start preview on a free port (record PID; kill by PID only — never pkill -f).
2. node ../../tools/visual-check/shot.mjs http://localhost:<port> /tmp/f5-iter<N> none 1440 900  (single replay) and with replay index 1 (parallel replay) to /tmp/f5-iter<N>p; also a 390x844 mobile shot.
3. Open the PNGs, write in VISUAL_LOG.md what is wrong vs the target look (be harsh), fix the biggest 2-3 issues, repeat.
Stop only when, in your own judgement from the images, the target look is met; then copy the final screenshots to apps/viewer/e2e/shots/final-*.png.

Also fix: ghost labels = "Kiro ·<4-char session suffix>" (or agent name); hide internal tools (tool_load, load_resource, update_session_information, introspect, disclose_context, validate_spec_format) by default; in the log, prefix each entry with the ghost label in the ghost's colour instead of "main", so parallel sessions are distinguishable.
E2E additions that must fail on the starting build: log text by default contains no "tool_load"; no ghost label longer than 16 characters; for the parallel replay at least 5 distinct ghost labels appear in the log; and a brightness check: compute mean luminance of the 3D canvas region from a Playwright screenshot buffer (decode PNG with zlib — no new dependencies — or use page.screenshot + an offscreen <canvas> drawImage/getImageData in the page) and require 0.10 < mean < 0.45.
Done check: cd apps/viewer && npx vitest run && npx tsc --noEmit -p . && npx vite build && node e2e/viewer.e2e.mjs, plus the final screenshots and VISUAL_LOG.md. Do not run npm install.
