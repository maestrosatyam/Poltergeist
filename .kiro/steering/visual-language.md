---
inclusion: fileMatch
fileMatch: "apps/viewer/**"
---

# Visual Language

This file governs every visual and interaction decision in `apps/viewer`. When in doubt, ask: does this make the agent activity *legible* without reading raw logs? Does it fit the haunted mansion metaphor? Is it accessible?

## Renderer

- **Default renderer**: Isometric SVG (2D projection, no WebGL). Clean, accessible, works on all devices, small bundle size.
- **Beta/experimental**: Three.js WebGL renderer available via flag for future 3D exploration.
- All visual specifications below apply to the SVG renderer.

## Assets and Style

- **Visual style**: Low-poly geometric shapes. Rooms as rectangles, ghosts as simple sprites, wards as circle overlays.
- **Colors**: Muted palette. Moonlight blue-grey for background, distinct hues for ghosts (avoid red and pure white), green for ectoplasm, red for block sparks, grey for tombstones.
- **No external 3D models required**: All visuals are code-generated SVG or simple geometries.

## Scene Layout

- **Rooms** = top-level repository folders, laid out as a floor plan using a squarified treemap sized by file count. Each room is a named space in the mansion.
- **Great hall** = a fixed scene element used for spec task candles (not implemented; PreTaskExec/PostTaskExec hooks never fired in Kiro CLI 3.8.1).
- **Garden** = a fixed scene element outside the mansion walls used for deleted file tombstones.
- **Salt circles** = ward overlays drawn on the floor of a room at the warded path's location.

## Agent Representation

- One **Ghost** per agent (main agent or sub-agent). Each ghost has a unique colour assigned on first appearance and displays a name label.
- Ghost colour palette: use distinct hues spaced evenly around the colour wheel; avoid red (reserved for block sparks) and pure white.
- Sub-agents whose identity is `unknown` receive a grey ghost with a `?` label.

## Event Visual Mappings

| NormalisedEvent | Visual |
|----------------|--------|
| `op: "read"` (tool_pre or tool_post) | Faint glow trail from ghost to target room, fades over 2 s |
| `op: "write"` (tool_post, ok: true) | Green ectoplasm applied to the file object in the room |
| Write object clicked | Panel listing edit events for that file (paths and timestamps only — no file contents) |
| `execute_bash` with `ok: false` | Rattle animation or indicator in the affected room |
| `task_pre` / `task_post` | (Not implemented — Kiro CLI 3.8.1 does not fire these hooks) |
| `ward_block` | **Climax moment**: red flash, screen shake, sparks at the salt circle, caption: "Blocked: \<tool\> → \<path\> (ward: \<name\>)" |
| `ward_allow` | Log entry only (no visual flash) |
| `file_delete` | File object replaced by a tombstone in the garden |
| `subagent_stop` | Ghost fades out |
| `session_start` | Ghost fades in |

## Timeline

- Scrubber at the bottom of the screen: horizontal track, draggable thumb.
- Controls: play/pause button, speed selector.
- **Real speed controls**: 0.5×, 1×, 2×, 4× (not fixed 1×/4×/16× — adapt to replay length).
- Current timestamp displayed as elapsed time from session start.
- All timeline controls MUST be fully keyboard-operable (tab, arrow keys, space for play/pause).

## UX Rules

- **"Scare me, then make it easy."** One primary action per screen. The first screen shows the replay. The primary action is "Draw a ward" (or "Load replay" on empty state).
- Empty states and error messages use a friendly ghost voice (first person from the ghost's perspective) but always end with a concrete next step for the user.
- No more than one modal or overlay open at a time.

## Accessibility

- A **text event log panel** runs alongside the visual scene. Every visual event MUST also appear as a text entry in this panel (screen-reader-friendly, keyboard-navigable with arrow keys).
- The timeline scrubber MUST be fully keyboard-operable.
- `prefers-reduced-motion`: replace animated ghosts with static position markers; disable camera motion; keep all text panel updates.
- No visual flashing above **3 Hz** at any time.
- All audio events (if any) MUST have text captions.
- At **360 px viewport width** or narrower, the text event log panel becomes the primary view and the visual scene is hidden or collapsed.

## Non-Goals for the Viewer

- No server-side rendering.
- No authentication or user accounts.
- No display of file contents anywhere in the UI.
- No sounds are required; if added, they must have captions and a mute control.
