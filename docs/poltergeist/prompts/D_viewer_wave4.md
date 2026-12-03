Implement Wave 4 (tasks 4.1–4.8) in apps/viewer only: the Poltergeist haunted-mansion replay viewer. Vite 8 + TypeScript + three 0.187 are installed (do not run npm install). Import the pipeline from the workspace packages @poltergeist/schema (parse, attribute) and @poltergeist/reducer (merge, reduce, step, HouseState); another session is finishing the reducer right now, so code against the interfaces in design.md.

## Input data
- Bundled replays live in apps/viewer/public/replays/ with manifest.json: { replays: [{ file, session, date, description, tree? }] }. `tree` (optional) is { root, folders: { "<top-level folder>": fileCount }, files } or a sibling "<file>.tree.json".
- A replay line may be a NormalisedEvent ({ v: 1, ... }) or a raw Kiro hook payload (has hook_event_name). Normalise raw lines with parse(line, { cwd: line.cwd }) — the same viewer must replay the raw logs this repo has been recording.
- Rooms = top-level folders from `tree` when present, else from the first path segment of every path seen in events; files at the repo root go to a "Foyer" room. Room size: squarified treemap by file count (tree) or touched-file count (fallback). Layout is stable for the whole replay.
- Users can also drop a .jsonl file onto the page (and pick it with a keyboard-accessible file button).
- Bundle the spike replay per task 4.6 (fixture → public/replays/sess_91ed4c8f.jsonl + manifest).

## Art direction (this is a Costume Contest entry: the visuals must be striking and coherent)
Assets: Kenney Graveyard Kit, CC0, already extracted at apps/viewer/public/assets/kenney/graveyard/*.glb with Textures/colormap.png (GLBs reference it). Write apps/viewer/public/assets/kenney/manifest.json listing what you use. Keep the primitive-geometry fallback when a GLB fails to load.
Useful models: character-ghost (animations: idle, walk, fall, die, emote-yes, emote-no), crypt-*, stone-wall*, brick-wall*, column-large, pillar-*, candle, candle-multiple, lantern-candle, fire-basket, altar-stone, coffin, urn-*, bench, iron-fence*, fence-gate, gravestone-*, grave, pine-crooked, pumpkin-carved, lightpost-single, rocks.
- The mansion: a dark stone floor plan, one walled room per folder (stone-wall pieces along room edges with gaps as doorways), room name on a small floating plaque (HTML/CSS2D label or canvas texture, legible). Props inside rooms scale with file count (urns, coffins, benches, candles as "furniture"); each touched file is represented by one prop instance; props for files an agent wrote glow with green ectoplasm (emissive + small particle drips).
- Great hall at one edge: altar-stone + candle rows; one candle per spec task (task_pre unlit, task_post lit with flicker light).
- Garden outside the walls: iron fence, crooked pines, pumpkins, lightposts; deleted files become gravestones here with the file name.
- Ghosts: one character-ghost per agent (main agent + each sub-agent), tinted by agent colour (hue from hash, golden ratio, avoid red which means "blocked"), semi-transparent, soft point light in its colour, name label above. They glide (walk animation, eased) to the room of each event; reads leave a faint dotted glow trail that fades; sub-agent ghosts fade in on invoke_sub_agent and play 'die' then fade out on subagent_stop.
- Failed shell command (tool_post execute_bash ok:false): the room's props rattle for 0.6 s.
- Ward: a salt circle (white ring with faint glyphs) on the warded room's floor; ward_block = red sparks burst at the circle + caption "Blocked: <tool> <path> (ward: <name>)" for 3 s. Wards come from ward_block/ward_allow events' paths and from an optional wards list in the manifest.
- Lighting/mood: moonlight (cool blue directional, soft shadows), FogExp2 dark purple-blue, UnrealBloomPass subtle (strength ~0.6), ACES tone mapping, sRGB output, slow idle camera drift around the mansion; user can orbit/zoom (OrbitControls) and click a room to focus it.
- Palette: night blues/purples, warm candle orange, ectoplasm green #7CFF9B, ward red #FF4D4D only for blocks. Typography: one readable UI font (system-ui), Halloween flavour only in headings (e.g. a single display font loaded locally or none).

## UI ("Scare me, then make it easy")
- Top bar: title "Poltergeist", replay picker (bundled replays), "Drop a log" button. Bottom: timeline scrubber (range input; arrows/Home/End/PageUp/PageDown), play/pause (Space), speed 1×/4×/16×, current time, event counter.
- Right panel: text event log (role="log", aria-live="polite" throttled to avoid flooding), each entry: time, ghost name, plain-English action ("Ghost 'main' wrote packages/ward/src/index.ts"), clickable to seek; keyboard navigable. Panel collapsible; below 768 px it becomes a bottom sheet and the log is the primary view at <= 360 px.
- Legend popover explaining every symbol (ghost, glow, ectoplasm, rattle, candle, salt circle, sparks, gravestone).
- Empty/error states in a friendly ghost voice that always say what to do next.
- prefers-reduced-motion: no camera drift, ghosts jump instead of glide, no rattle/flicker; never flash above 3 Hz.
- Performance: instanced meshes where many props; cap DPR at 2; 60 fps target on a laptop with ~2,000 events; precompute HouseState at a few keyframes so scrubbing is instant.

## Tests and done check
Unit tests per task 4.7 (treemap snapshot; replay handler maps each event kind to the right scene change using a mock scene; raw-hook-line normalisation). Done check: cd apps/viewer && npx vitest run && npx tsc --noEmit -p . && npx vite build — paste the final output. Also start `npx vite preview --port 4173 --strictPort` only long enough to confirm it serves, then stop it.

Rules: touch only apps/viewer (and its tasks.md checkboxes 4.1–4.8). Work directly; sub-agents only for read-only research. Do not edit root package.json/package-lock.json.
