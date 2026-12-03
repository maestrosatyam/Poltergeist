import { describe, it, expect } from 'vitest'
import * as fc from 'fast-check'
import { treemap, type TreemapNode } from './treemap'

describe('treemap', () => {
  it('property: areas sum to bounds area within 1e-6 relative', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 20 }),
        fc.integer({ min: 10, max: 100 }),
        fc.integer({ min: 10, max: 100 }),
        (count, width, height) => {
          // Generate random positive weights
          const nodes: TreemapNode[] = Array.from({ length: count }, (_, i) => ({
            name: `node${i}`,
            value: Math.random() * 100 + 1,
          }))
          
          const bounds = { x: 0, z: 0, width, height }
          const rects = treemap(nodes, bounds)
          
          const totalArea = rects.reduce((sum, r) => sum + r.width * r.height, 0)
          const boundsArea = width * height
          const relativeError = Math.abs(totalArea - boundsArea) / boundsArea
          
          expect(relativeError).toBeLessThan(1e-6)
        }
      ),
      { numRuns: 300 }
    )
  })

  it('property: every rect lies inside bounds', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 20 }),
        fc.integer({ min: 10, max: 100 }),
        fc.integer({ min: 10, max: 100 }),
        fc.integer({ min: -50, max: 50 }),
        fc.integer({ min: -50, max: 50 }),
        (count, width, height, offsetX, offsetZ) => {
          const nodes: TreemapNode[] = Array.from({ length: count }, (_, i) => ({
            name: `node${i}`,
            value: Math.random() * 100 + 1,
          }))
          
          const bounds = { x: offsetX, z: offsetZ, width, height }
          const rects = treemap(nodes, bounds)
          
          for (const rect of rects) {
            expect(rect.x).toBeGreaterThanOrEqual(bounds.x)
            expect(rect.z).toBeGreaterThanOrEqual(bounds.z)
            expect(rect.x + rect.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1e-6)
            expect(rect.z + rect.height).toBeLessThanOrEqual(bounds.z + bounds.height + 1e-6)
          }
        }
      ),
      { numRuns: 300 }
    )
  })

  it('property: no two rects overlap (positive-area intersection)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 20 }),
        fc.integer({ min: 10, max: 100 }),
        fc.integer({ min: 10, max: 100 }),
        (count, width, height) => {
          const nodes: TreemapNode[] = Array.from({ length: count }, (_, i) => ({
            name: `node${i}`,
            value: Math.random() * 100 + 1,
          }))
          
          const bounds = { x: 0, z: 0, width, height }
          const rects = treemap(nodes, bounds)
          
          // Check all pairs
          for (let i = 0; i < rects.length; i++) {
            for (let j = i + 1; j < rects.length; j++) {
              const a = rects[i]
              const b = rects[j]
              
              // Calculate intersection
              const xOverlap = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
              const zOverlap = Math.max(0, Math.min(a.z + a.height, b.z + b.height) - Math.max(a.z, b.z))
              const overlapArea = xOverlap * zOverlap
              
              // Allow tiny numerical errors but no real overlap
              expect(overlapArea).toBeLessThan(1e-6)
            }
          }
        }
      ),
      { numRuns: 300 }
    )
  })

  it('property: each rect area is proportional to its weight within 1e-6', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 20 }),
        fc.integer({ min: 10, max: 100 }),
        fc.integer({ min: 10, max: 100 }),
        (count, width, height) => {
          const nodes: TreemapNode[] = Array.from({ length: count }, (_, i) => ({
            name: `node${i}`,
            value: Math.random() * 100 + 1,
          }))
          
          const bounds = { x: 0, z: 0, width, height }
          const rects = treemap(nodes, bounds)
          
          const totalWeight = nodes.reduce((sum, n) => sum + n.value, 0)
          const boundsArea = width * height
          
          for (const rect of rects) {
            const node = nodes.find(n => n.name === rect.name)!
            const expectedArea = (node.value / totalWeight) * boundsArea
            const actualArea = rect.width * rect.height
            const relativeError = Math.abs(actualArea - expectedArea) / expectedArea
            
            expect(relativeError).toBeLessThan(1e-6)
          }
        }
      ),
      { numRuns: 300 }
    )
  })

  it('concrete 8-folder case: proper squarified layout', () => {
    // Real-world case from Poltergeist: 8 folders with sqrt(n)+3 weighting
    const nodes: TreemapNode[] = [
      { name: 'apps', value: Math.sqrt(115) + 3 },
      { name: 'packages', value: Math.sqrt(48) + 3 },
      { name: 'docs', value: Math.sqrt(27) + 3 },
      { name: '.kiro', value: Math.sqrt(15) + 3 },
      { name: '.', value: Math.sqrt(11) + 3 },
      { name: 'tools', value: Math.sqrt(10) + 3 },
      { name: 'power', value: Math.sqrt(5) + 3 },
      { name: 'deploy', value: Math.sqrt(2) + 3 },
    ]
    const bounds = { x: 0, z: 0, width: 24, height: 16 }
    
    const rects = treemap(nodes, bounds)
    
    // All rects exist
    expect(rects.length).toBe(8)
    
    // Areas are proportional
    const totalWeight = nodes.reduce((sum, n) => sum + n.value, 0)
    for (const rect of rects) {
      const node = nodes.find(n => n.name === rect.name)!
      const expectedArea = (node.value / totalWeight) * (bounds.width * bounds.height)
      const actualArea = rect.width * rect.height
      const relErr = Math.abs(actualArea - expectedArea) / expectedArea
      expect(relErr).toBeLessThan(1e-6)
    }
    
    // All rects within bounds
    for (const rect of rects) {
      expect(rect.x).toBeGreaterThanOrEqual(bounds.x)
      expect(rect.z).toBeGreaterThanOrEqual(bounds.z)
      expect(rect.x + rect.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1e-6)
      expect(rect.z + rect.height).toBeLessThanOrEqual(bounds.z + bounds.height + 1e-6)
    }
    
    // Aspect ratios: squarified minimizes worst AR but doesn't guarantee a specific bound
    // With highly variable weights, some thin rects are unavoidable
    const aspectRatios = rects.map(r => Math.max(r.width, r.height) / Math.min(r.width, r.height))
    const maxAspect = Math.max(...aspectRatios)
    
    // Rooms, not corridors (matches treemap.gate.test.ts). The earlier assertions here
    // ("apps and packages share a row", "max aspect < 25") encoded the old corridor layout.
    expect(maxAspect).toBeLessThanOrEqual(3)
  })
})
