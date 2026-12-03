# Poltergeist Viewer

A haunted mansion Three.js visualization for Kiro agent replay sessions.

## Features

- **Squarified treemap room layout**: Each top-level folder becomes a walled room, sized by file count
- **Ghost agents**: Semi-transparent, color-coded by agent ID, glide between rooms
- **Ectoplasm glow**: Written files emit green particles
- **Ward salt circles**: Protected paths show white rings on the floor
- **Ward blocks**: Red sparks and captions when agents hit wards
- **Gravestones**: Deleted files appear in the garden
- **Candles**: Spec tasks appear as candles in the great hall (unlit → lit)
- **Rattling**: Failed shell commands shake room props
- **Timeline scrubber**: Play/pause, speed control (1×/4×/16×), keyboard navigation
- **Event log**: Human-readable text log with timestamps
- **Accessibility**: Reduced motion support, keyboard navigation, mobile-friendly

## Usage

```bash
# Development
npm run dev

# Production build
npm run build

# Preview production build
npm run preview

# Tests
npm test
```

## Loading Replays

1. **Bundled replays**: Select from dropdown (includes hook spike verification run)
2. **Drop a file**: Drag & drop any `.jsonl` file onto the page
3. **File picker**: Click "Drop a log" button (keyboard accessible)

## Architecture

- `src/lib/treemap.ts`: Squarified treemap layout algorithm
- `src/lib/replayLoader.ts`: Parse and load `.jsonl` replays
- `src/lib/sceneMapper.ts`: Map `HouseState` to 3D scene state
- `src/lib/sceneManager.ts`: Three.js scene setup and rendering
- `src/lib/eventLogger.ts`: Human-readable event formatting
- `src/main.ts`: Application entry point and UI

## Credits

- 3D assets: [Kenney Graveyard Kit](https://kenney.nl/assets/graveyard-kit) (CC0)
- Three.js: [MIT License](https://github.com/mrdoob/three.js)
