---
inclusion: fileMatch
fileMatch: "apps/viewer/**"
---

# Visual Language

This file governs every visual and interaction decision in `apps/viewer`. When in doubt, ask: does this make the agent activity *legible* without reading raw logs? Does it fit the haunted mansion metaphor? Is it accessible?

## Assets

- **3D assets**: Kenney Graveyard Kit (CC0) and Kenney Furniture Kit (CC0). Low-poly only. No custom meshes unless a required element has no Kenney equivalent.
- **Lighting**: single moonlight directional light (blue-white, low angle), ambient fill at 10–15% intensity.
- **Post-processing**: fog (exponential, grey-blue), bloom (threshold 0.8, strength 0.4). No other post-processing effects.
- **Camera**: slow, smooth orbit — no instant cuts or rapid pans. Camera motion is disabled when `prefers-reduced-motion` is active.

## Scene Layout

- **Rooms** = top-level repository folders, laid out as a floor plan using a squarified treemap sized by file count. Each room is a named space in the mansion.
- **Furniture clusters** = deeper sub-folders, placed as grouped objects within their parent room.
- **Great hall** = a fixed scene element used for spec task candles.
- **Garden** = a fixed scene element outside the mansion walls used for deleted file tombstones.
- **Salt circles** = ward overlays drawn on the floor of a room at the warded path's location.

## Agent Representation

- One **Ghost** per agent (main agent or sub-agent). Each ghost has a unique colour assigned on first appearance and displays a name label above it.
- Ghost colour palette: use distinct hues spaced evenly around the colour wheel; avoid red (reserved for block sparks) and pure white.
- Sub-agents whose identity is `unknown` receive a grey ghost with a `?` label.

## Event Visual Mappings

| NormalisedEvent | Visual |
|----------------|--------|
| `op: "read"` (tool_pre or tool_post) | Faint glow trail from ghost to target room, fades over 2 s |
| `op: "write"` (tool_post, ok: true) | Green ectoplasm applied to the file object in the room |
| Write object clicked | Panel listing edit events for that file (paths and timestamps only — no file contents) |
| `execute_bash` with `ok: false` | Rattle animation on furniture in the affected room |
| `task_pre` / `task_post` | Candle placed or illuminated in the great hall |
| `ward_block` | Sparks at the salt circle on the blocked path's room + caption: "Blocked: \<tool\> → \<path\> (ward: \<name\>)" |
| `ward_allow` | No visual (logged in text panel only) |
| `file_delete` | File object replaced by a tombstone in the garden |
| `subagent_stop` | Ghost fades out |
| `session_start` | Ghost fades in |

## Timeline

- Scrubber at the bottom of the screen: horizontal track, draggable thumb.
- Controls: play/pause button, speed selector (1×, 4×, 16×).
- Current timestamp displayed as elapsed time from session start.
- All timeline controls MUST be fully keyboard-operable (tab, arrow keys, space for play/pause).

## UX Rules

- **"Scare me, then make it easy."** One primary action per screen. The first screen shows the replay. The primary action is "Draw a ward" (or "Load replay" on empty state).
- Empty states and error messages use a friendly ghost voice (first person from the ghost's perspective) but always end with a concrete next step for the user.
- No more than one modal or overlay open at a time.

## Accessibility

- A **text event log panel** runs alongside the Three.js scene. Every visual event MUST also appear as a text entry in this panel (screen-reader-friendly, keyboard-navigable with arrow keys).
- The timeline scrubber MUST be fully keyboard-operable.
- `prefers-reduced-motion`: replace animated ghosts with static position markers; disable camera motion; keep all text panel updates.
- No visual flashing above **3 Hz** at any time.
- All audio events (if any) MUST have text captions.
- At **360 px viewport width** or narrower, the text event log panel becomes the primary view and the Three.js canvas is hidden or collapsed.

## Non-Goals for the Viewer

- No server-side rendering.
- No authentication or user accounts.
- No display of file contents anywhere in the UI.
- No sounds are required; if added, they must have captions and a mute control.
