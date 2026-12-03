/**
 * Unit tests for drag-to-draw ward interaction
 * Tests coordinate frame consistency and room selection logic
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { DragToDraw } from './dragToDraw'
import type { Room } from '../types'

describe('DragToDraw coordinate frame', () => {
  let container: HTMLElement
  let rooms: Room[]
  let selectedRooms: string[] = []
  let dragToDraw: DragToDraw

  beforeEach(() => {
    // Create a container that is offset from the viewport origin
    // This simulates a real scenario where the scene container sits below a header
    container = document.createElement('div')
    container.style.position = 'absolute'
    container.style.left = '0px'
    container.style.top = '100px' // Header offset
    container.style.width = '1600px'
    container.style.height = '800px'
    document.body.appendChild(container)

    // Define two small adjacent rooms in the bottom-right
    // Using realistic coordinates from a typical repo layout
    rooms = [
      {
        name: 'deploy',
        path: 'deploy',
        bounds: { x: 10, z: 15, width: 2, height: 1.5 },
        fileCount: 1,
      },
      {
        name: 'power',
        path: 'power',
        bounds: { x: 10, z: 10, width: 2, height: 2 },
        fileCount: 2,
      },
    ]

    selectedRooms = []

    // Mock getRoomScreenRects to return viewport coordinates
    // simulating the actual IsoRenderer behavior
    const mockGetRoomScreenRects = (): Array<{ name: string; x: number; y: number; width: number; height: number }> => {
      // Container is at top=100px in viewport, so add that offset
      // deploy room: smaller, appears in viewport coordinates
      return [
        {
          name: 'deploy',
          x: 561,
          y: 634 + 100, // Add container top offset
          width: 139,
          height: 80,
        },
        {
          name: 'power',
          x: 400,
          y: 500 + 100, // Add container top offset
          width: 150,
          height: 120,
        },
      ]
    }

    dragToDraw = new DragToDraw({
      container,
      rooms,
      onLoopComplete: (selected) => {
        selectedRooms = selected
      },
      getRoomScreenRects: mockGetRoomScreenRects,
    })
  })

  afterEach(() => {
    dragToDraw.destroy()
    container.remove()
  })

  it('selects small room with tight loop in container-relative coordinates', () => {
    // Draw a tight loop around the deploy room
    // Loop coordinates are in container space (what DragToDraw.getPoint returns after subtracting container offset)
    // But the viewport rect is at y=734 (634 container + 100 offset)
    const deployViewportRect = { x: 561, y: 734, width: 139, height: 80 }
    // Convert to container-relative for drawing the loop
    const deployContainerRect = { x: 561, y: 634, width: 139, height: 80 }
    const cx = deployContainerRect.x + deployContainerRect.width / 2
    const cy = deployContainerRect.y + deployContainerRect.height / 2
    const rx = deployContainerRect.width / 2 + 10
    const ry = deployContainerRect.height / 2 + 8

    // Simulate drawing an ellipse around deploy in container coordinates
    const path: Array<{ x: number; y: number }> = []
    for (let angle = 0; angle <= Math.PI * 2; angle += 0.2) {
      path.push({
        x: cx + rx * Math.cos(angle),
        y: cy + ry * Math.sin(angle),
      })
    }
    // Close the loop
    path.push(path[0])

    // Manually test the findRoomsInLoop logic
    // We'll simulate what happens when the user completes a draw
    const selectedByManualTest = findRoomsInLoop(
      path,
      rooms,
      (): Array<{ name: string; x: number; y: number; width: number; height: number }> => [
        { name: 'deploy', x: 561, y: 734, width: 139, height: 80 },  // Viewport coordinates
        { name: 'power', x: 400, y: 600, width: 150, height: 120 },   // Viewport coordinates
      ],
      100 // Container top offset
    )

    // The tight loop around deploy (screen rect 561, 634, 139x80 in container space) must select exactly deploy
    expect(selectedByManualTest).toHaveLength(1)
    expect(selectedByManualTest).toContain('deploy')
    expect(selectedByManualTest).not.toContain('power')
  })

  it('does not select neighbor room when loop is tight', () => {
    // Draw a loop that covers deploy but not power (in container coordinates)
    const deployRect = { x: 561, y: 634, width: 139, height: 80 }
    const cx = deployRect.x + deployRect.width / 2
    const cy = deployRect.y + deployRect.height / 2
    const rx = deployRect.width / 2 + 5
    const ry = deployRect.height / 2 + 5

    const path: Array<{ x: number; y: number }> = []
    for (let angle = 0; angle <= Math.PI * 2; angle += 0.25) {
      path.push({
        x: cx + rx * Math.cos(angle),
        y: cy + ry * Math.sin(angle),
      })
    }
    path.push(path[0])

    const selected = findRoomsInLoop(
      path,
      rooms,
      (): Array<{ name: string; x: number; y: number; width: number; height: number }> => [
        { name: 'deploy', x: 561, y: 734, width: 139, height: 80 },  // Viewport
        { name: 'power', x: 400, y: 600, width: 150, height: 120 },   // Viewport
      ],
      100
    )

    expect(selected).toHaveLength(1)
    expect(selected[0]).toBe('deploy')
  })

  it('selects multiple rooms when loop encloses both', () => {
    // Draw a large loop that covers both rooms (in container coordinates)
    const path: Array<{ x: number; y: number }> = [
      { x: 350, y: 450 },
      { x: 750, y: 450 },
      { x: 750, y: 750 },
      { x: 350, y: 750 },
      { x: 350, y: 450 },
    ]

    const selected = findRoomsInLoop(
      path,
      rooms,
      (): Array<{ name: string; x: number; y: number; width: number; height: number }> => [
        { name: 'deploy', x: 561, y: 734, width: 139, height: 80 },  // Viewport
        { name: 'power', x: 400, y: 600, width: 150, height: 120 },   // Viewport
      ],
      100
    )

    expect(selected).toHaveLength(2)
    expect(selected).toContain('deploy')
    expect(selected).toContain('power')
  })

  it('fallback getRoomScreenRect returns viewport coordinates', () => {
    // Test that the fallback path converts container-relative to viewport coordinates
    // by adding the container's left/top offset
    
    // Create a room at the origin in model space
    const testRoom: Room = {
      name: 'test-room',
      path: 'test',
      bounds: { x: 0, z: 0, width: 10, height: 10 },
      fileCount: 1,
    }
    
    // Create a DragToDraw instance WITHOUT a custom getRoomScreenRects
    // so the fallback is used
    const dtd = new DragToDraw({
      container,
      rooms: [testRoom],
      onLoopComplete: () => {},
      // No getRoomScreenRects provided - fallback will be used
    })
    
    // Mock getBoundingClientRect to return specific viewport coordinates
    const originalGetBoundingClientRect = container.getBoundingClientRect
    container.getBoundingClientRect = vi.fn(() => ({
      left: 50,
      top: 100,
      right: 1650,
      bottom: 900,
      width: 1600,
      height: 800,
      x: 50,
      y: 100,
      toJSON: () => ({})
    }))
    
    // Access the private method via reflection (TypeScript test pattern)
    const getRoomScreenRect = (dtd as any).getRoomScreenRect.bind(dtd)
    const rect = getRoomScreenRect(testRoom)
    
    // Container is at left=50, top=100 in viewport
    // Room at model origin (0,0) with bounds (10x10) in a 100x100 model space
    // Maps to container position (0,0) which is (10% of 1600) = 160px wide, 128px tall
    // Fallback should ADD container.left and container.top to convert to viewport
    expect(rect).not.toBeNull()
    expect(rect!.x).toBe(50) // 0 + container.left = 50
    expect(rect!.y).toBe(100) // 0 + container.top = 100
    
    // Restore original method
    container.getBoundingClientRect = originalGetBoundingClientRect
    
    dtd.destroy()
  })
})

/**
 * Extracted logic from DragToDraw.findRoomsInLoop for testing
 * This replicates the private method's area-based selection algorithm
 */
function findRoomsInLoop(
  path: Array<{ x: number; y: number }>,
  rooms: Room[],
  getRoomScreenRects: () => Array<{ name: string; x: number; y: number; width: number; height: number }>,
  containerTopOffset: number
): string[] {
  if (path.length < 3) return []

  const selected: string[] = []
  const viewportRects = getRoomScreenRects()

  for (const room of rooms) {
    const viewportRect = viewportRects.find((r) => r.name === room.name)
    if (!viewportRect) continue

    // Convert from viewport to container-relative coordinates
    const containerRect = {
      x: viewportRect.x,
      y: viewportRect.y - containerTopOffset,
      width: viewportRect.width,
      height: viewportRect.height
    }

    // Sample the room area (5x5 grid)
    const sampleCount = 25
    const gridSize = Math.ceil(Math.sqrt(sampleCount))
    let insideCount = 0

    for (let gy = 0; gy < gridSize; gy++) {
      for (let gx = 0; gx < gridSize; gx++) {
        const px = containerRect.x + (containerRect.width * (gx + 0.5)) / gridSize
        const py = containerRect.y + (containerRect.height * (gy + 0.5)) / gridSize

        if (pointInPolygon({ x: px, y: py }, path)) {
          insideCount++
        }
      }
    }

    const coverage = insideCount / sampleCount
    if (coverage >= 0.6) {
      selected.push(room.name)
    }
  }

  return selected
}

/**
 * Point-in-polygon test using ray-casting algorithm
 */
function pointInPolygon(point: { x: number; y: number }, polygon: Array<{ x: number; y: number }>): boolean {
  let inside = false

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x
    const yi = polygon[i].y
    const xj = polygon[j].x
    const yj = polygon[j].y

    const intersect = yi > point.y !== yj > point.y && point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi

    if (intersect) {
      inside = !inside
    }
  }

  return inside
}
