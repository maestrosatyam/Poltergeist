# Poltergeist Viewer

An isometric SVG visualization of Kiro agent replay sessions, styled as a haunted mansion.

## Features

- **Isometric SVG renderer** (default): 2D projection, accessible, works on all devices. A Three.js 3D view is available as a beta under View; it is heavy on machines without a GPU.
- **Squarified treemap room layout**: Each top-level folder becomes a room, sized by file count
- **Ghost agents**: Color-coded by agent ID, move between rooms
- **Ward blocks**: Red flash, screen shake, sparks at salt circle, caption with ward name
- **Timeline scrubber**: Play/pause, speed control (0.5x, 1x, 2x, 4x), keyboard navigation
- **Event log**: Human-readable text log with timestamps, auto-scrolls
- **Accessibility**: Reduced motion support, keyboard navigation, screen readers

## Usage

npm run dev / npm run build / npm test / npm run a11y

## Notes

- Spec task candles are not implemented (PreTaskExec/PostTaskExec hooks never fired in Kiro CLI 3.8.1)
- The default view is SVG; the Three.js 3D view is a beta option (View → 3D view)
