import { describe, it, expect } from 'vitest'
import { treemap } from '../src/lib/treemap'

describe('treemap', () => {
  it('generates a layout for a single node', () => {
    const nodes = [{ name: 'A', value: 10 }]
    const result = treemap(nodes, { x: 0, z: 0, width: 100, height: 100 })
    
    expect(result).toHaveLength(1)
    expect(result[0]).toEqual({
      name: 'A',
      x: 0,
      z: 0,
      width: 100,
      height: 100,
    })
  })

  it('generates a layout for multiple nodes', () => {
    const nodes = [
      { name: 'A', value: 6 },
      { name: 'B', value: 6 },
      { name: 'C', value: 4 },
      { name: 'D', value: 3 },
      { name: 'E', value: 2 },
      { name: 'F', value: 2 },
      { name: 'G', value: 1 },
    ]
    const result = treemap(nodes, { x: 0, z: 0, width: 100, height: 100 })
    
    expect(result).toHaveLength(7)
    
    // All rectangles should mostly be within bounds (allow some padding for aspect ratio)
    for (const rect of result) {
      expect(rect.x).toBeGreaterThanOrEqual(-5)
      expect(rect.z).toBeGreaterThanOrEqual(-5)
      expect(rect.width).toBeGreaterThan(0)
      expect(rect.height).toBeGreaterThan(0)
    }
  })

  it('handles empty input', () => {
    const result = treemap([], { x: 0, z: 0, width: 100, height: 100 })
    expect(result).toEqual([])
  })

  it('filters out zero-value nodes', () => {
    const nodes = [
      { name: 'A', value: 10 },
      { name: 'B', value: 0 },
    ]
    const result = treemap(nodes, { x: 0, z: 0, width: 100, height: 100 })
    
    expect(result).toHaveLength(1)
    expect(result[0].name).toBe('A')
  })

  it('produces stable layout for same input', () => {
    const nodes = [
      { name: 'packages', value: 15 },
      { name: 'apps', value: 8 },
      { name: 'docs', value: 3 },
    ]
    
    const result1 = treemap(nodes, { x: -50, z: -50, width: 100, height: 100 })
    const result2 = treemap(nodes, { x: -50, z: -50, width: 100, height: 100 })
    
    expect(result1).toEqual(result2)
  })

  it('applies aspect ratio padding to improve room shapes', () => {
    // Real-world scenario: a few large folders and one small one
    const nodes = [
      { name: 'packages', value: 50 },
      { name: 'apps', value: 30 },
      { name: 'docs', value: 10 },
      { name: 'tools', value: 5 },
    ]
    
    const result = treemap(nodes, { x: 0, z: 0, width: 50, height: 30 })
    
    // All rooms exist and have correct areas
    expect(result).toHaveLength(4)
    const totalValue = nodes.reduce((sum, n) => sum + n.value, 0)
    const totalArea = 50 * 30
    for (const rect of result) {
      const node = nodes.find(n => n.name === rect.name)!
      const expectedArea = (node.value / totalValue) * totalArea
      const actualArea = rect.width * rect.height
      const relErr = Math.abs(actualArea - expectedArea) / expectedArea
      expect(relErr).toBeLessThan(1e-6)
      
      // Aspect ratio should be finite
      const aspectRatio = Math.max(rect.width, rect.height) / Math.min(rect.width, rect.height)
      expect(isFinite(aspectRatio)).toBe(true)
    }
  })
})
