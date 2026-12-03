/**
 * Squarified treemap layout algorithm
 * Based on Bruls, Huizing, van Wijk (2000)
 */

export interface TreemapNode {
  name: string
  value: number
}

export interface TreemapRect {
  name: string
  x: number
  z: number
  width: number
  height: number
}

/**
 * Calculate worst aspect ratio for a row laid out with given width
 * w is the length of the side the row occupies
 */
function worst(row: number[], w: number): number {
  if (row.length === 0 || w === 0) return Infinity
  
  const s = row.reduce((sum, val) => sum + val, 0)
  if (s === 0) return Infinity
  
  const rmax = Math.max(...row)
  const rmin = Math.min(...row)
  
  // Row height is s/w, so each rect has dimensions: (area_i * w / s, s / w)
  // Aspect ratio of rect i is max(area_i * w / s * w / s, s / w * s / (area_i * w))
  // = max(area_i * w^2 / s^2, s^2 / (area_i * w^2))
  return Math.max(
    (w * w * rmax) / (s * s),
    (s * s) / (w * w * rmin)
  )
}

/**
 * Squarified treemap core algorithm
 */
function squarify(
  c: { value: number; name: string }[],
  x: number,
  z: number,
  w: number,
  h: number,
  rects: TreemapRect[]
): void {
  if (c.length === 0) return
  
  if (c.length === 1) {
    rects.push({ name: c[0].name, x, z, width: w, height: h })
    return
  }

  // Build row using the shorter side length for aspect ratio calculation
  const shortSide = Math.min(w, h)
  let row: { value: number; name: string }[] = []
  let remaining = [...c]
  
  while (remaining.length > 0) {
    const candidate = [...row, remaining[0]]
    const candidateValues = candidate.map(item => item.value)
    const rowValues = row.map(item => item.value)
    
    if (row.length === 0 || worst(candidateValues, shortSide) <= worst(rowValues, shortSide)) {
      row.push(remaining[0])
      remaining = remaining.slice(1)
    } else {
      break
    }
  }

  // Layout the row along the shorter side
  const rowSum = row.reduce((sum, item) => sum + item.value, 0)
  
  if (h <= w) {
    // Height is shorter or equal: lay out row spanning full height
    // Each rectangle has height varying, width = rowSum / h
    const rowWidth = rowSum / h
    let currentZ = z
    
    for (const item of row) {
      const nodeHeight = (item.value / rowSum) * h
      rects.push({
        name: item.name,
        x,
        z: currentZ,
        width: rowWidth,
        height: nodeHeight,
      })
      currentZ += nodeHeight
    }
    
    // Recurse into remaining rectangle
    if (remaining.length > 0) {
      squarify(remaining, x + rowWidth, z, w - rowWidth, h, rects)
    }
  } else {
    // Width is shorter: lay out row spanning full width
    // Each rectangle has width varying, height = rowSum / w
    const rowHeight = rowSum / w
    let currentX = x
    
    for (const item of row) {
      const nodeWidth = (item.value / rowSum) * w
      rects.push({
        name: item.name,
        x: currentX,
        z,
        width: nodeWidth,
        height: rowHeight,
      })
      currentX += nodeWidth
    }
    
    // Recurse into remaining rectangle
    if (remaining.length > 0) {
      squarify(remaining, x, z + rowHeight, w, h - rowHeight, rects)
    }
  }
}

/**
 * Generate a treemap layout for rooms
 */
export function treemap(
  nodes: TreemapNode[],
  bounds: { x: number; z: number; width: number; height: number }
): TreemapRect[] {
  if (nodes.length === 0) return []
  
  // Filter out zero or negative values
  const validNodes = nodes.filter(node => node.value > 0)
  if (validNodes.length === 0) return []

  // Sort descending by value (required for squarified algorithm)
  const sorted = [...validNodes].sort((a, b) => b.value - a.value)
  
  // Normalize to area
  const totalValue = sorted.reduce((sum, node) => sum + node.value, 0)
  const area = bounds.width * bounds.height
  const normalized = sorted.map(node => ({
    name: node.name,
    value: node.value / totalValue * area
  }))

  const rects: TreemapRect[] = []
  squarify(normalized, bounds.x, bounds.z, bounds.width, bounds.height, rects)

  return rects
}
