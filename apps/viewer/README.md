# Poltergeist Viewer

An isometric SVG visualization of Kiro agent replay sessions, styled as a haunted mansion.

## Features

- **Isometric SVG renderer** (default): 2D projection, accessible, works on all devices. A Three.js 3D view is available as a beta under View; it is heavy on machines without a GPU.
- **Atmospheric haunting**: Drifting fog layers, moonlit clouds, flickering candle light pools, bats and ravens crossing the sky, dead trees swaying in the wind, cobwebs in corners, jack-o'-lantern glow
- **Ghost effects**: Ghosts materialize (fade+scale+glow) on first action, dissipate on session end, leave wispy fading trails while moving, have glowing eyes, write ectoplasm to files
- **Lightning on ward blocks**: Soft full-scene flash (< 0.2s, max 3 flashes/second), small scene shake, sparks and ring flare at the ward circle
- **Procedural sound** (WebAudio only, no samples): Ambient drone + wind bed, low organ stinger and thunder rumble on ward blocks, soft whoosh on ghost room changes, small bell on write approval. Sound is OFF by default; toggle with the Sound button in the header. State persists in localStorage. Volume is modest.
- **Effects budget**: The Effects toggle in the header hides all decoration (fog, creatures, trails, flicker) and stops animation. Lite mode is automatic on phones (viewport ≤ 480px) and when frame time drops below ~30 fps for 2 seconds. prefers-reduced-motion: no shake, no flash flicker, fog static, creatures hidden, block still pauses with dialog.
- **Squarified treemap room layout**: Each top-level folder becomes a room, sized by file count
- **Ward blocks**: Red flash, screen shake, sparks at salt circle, caption with ward name
- **Timeline scrubber**: Play/pause, speed control (0.5x, 1x, 2x, 4x), keyboard navigation
- **Event log**: Human-readable text log with timestamps, auto-scrolls
- **Accessibility**: Reduced motion support, keyboard navigation, screen readers

## Photosensitivity

The viewer respects photosensitivity limits:
- Lightning flashes are brief (< 0.2s) and rate-limited to max 3 flashes per second
- prefers-reduced-motion disables all flashing, shaking, and rapid animation
- Effects toggle disables all decoration and animation

## Usage

npm run dev / npm run build / npm test / npm run a11y

## Notes

- Spec task candles are not implemented (PreTaskExec/PostTaskExec hooks never fired in Kiro CLI 3.8.1)
- The default view is SVG; the Three.js 3D view is a beta option (View → 3D view)
- Atmosphere decoration is cosmetic and can be disabled with the Effects toggle
- Sound is procedurally generated with WebAudio (no samples or third-party music) and OFF by default
