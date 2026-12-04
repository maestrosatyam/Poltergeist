import type { NormalisedEvent } from '@poltergeist/schema'
import { formatGhostLabel } from './ghostLabel'

/**
 * Generate a deterministic colour from a string (for ghost identification).
 * Uses golden ratio hash to distribute hues.
 */
function computeGhostColour(id: string): string {
  let hash = 0
  for (let i = 0; i < id.length; i++) {
    hash = id.charCodeAt(i) + ((hash << 5) - hash)
  }
  
  // Use golden ratio to distribute hues
  const goldenRatio = 0.618033988749895
  const hue = Math.abs(hash * goldenRatio % 1)
  
  // Convert to HSL string, excluding red (hue 0° ± 20°) and pure white
  const degrees = Math.floor(hue * 360)
  
  // Exclude red hues (0-20 and 340-360 degrees)
  let safeDegrees = degrees
  if (degrees < 20) {
    safeDegrees = 30
  } else if (degrees > 340) {
    safeDegrees = 330
  }
  
  return `hsl(${safeDegrees}, 70%, 60%)`
}

export interface LogEntry {
  time: string
  ghost: string
  ghostColor: string
  action: string
  event: NormalisedEvent
  isWardBlock: boolean
  isWardAllow: boolean
  wardName?: string
  isInternal: boolean
}

const INTERNAL_TOOLS = new Set([
  'tool_load',
  'load_resource',
  'update_session_information',
  'introspect',
  'disclose_context',
  'validate_spec_format',
])

/**
 * Convert event to human-readable log entry in plain English
 */
export function formatEvent(event: NormalisedEvent, wardManifest?: Map<string, string>): LogEntry {
  const time = new Date(event.ts).toLocaleTimeString()
  
  // For ghost name, use the same logic as the reducer's key
  const ghostKey = event.agent.id || event.agent.name || event.session
  const ghost = formatGhostLabel({ ...event.agent, id: event.agent.id || ghostKey })
  
  // Compute ghost color using the same key the reducer uses
  const ghostColor = computeGhostColour(ghostKey)
  
  let action = ''
  let isWardBlock = false
  let isWardAllow = false
  let wardName: string | undefined
  let isInternal = false
  
  switch (event.kind) {
    case 'session_start':
      action = 'Session started'
      break
    case 'session_end':
      action = 'Session ended'
      break
    case 'prompt':
      action = 'received a prompt'
      break
    case 'tool_post':
      // Check if internal tool
      if (event.tool && INTERNAL_TOOLS.has(event.tool)) {
        isInternal = true
        action = '' // Will be filtered
        break
      }

      // Check if MCP tool (contains ::)
      if (event.tool && event.tool.includes('::')) {
        const parts = event.tool.split('::')
        const server = parts[0]
        const tool = parts[1]
        
        // Special formatting for Poltergeist MCP tools
        if (server === 'mcp_poltergeist_medium' || server === 'poltergeist_medium' || server === 'poltergeist-medium') {
          const friendlyNames: Record<string, string> = {
            'list_wards': 'list wards',
            'who_touched': 'who touched',
            'session_summary': 'session summary',
            'list_blocks': 'list blocks',
            'add_ward': 'add ward',
          }
          const friendlyName = friendlyNames[tool] || tool
          action = `consulted Poltergeist (${friendlyName})`
        } else {
          action = `consulted ${server} (${tool})`
        }
      } else if (event.op === 'read' && event.paths.length > 0) {
        action = `read ${event.paths[0]}`
      } else if (event.op === 'write' && event.paths.length > 0) {
        action = `wrote ${event.paths[0]}`
      } else if (event.op === 'shell') {
        const dir = event.paths.length > 0 ? ` in ${event.paths[0]}` : ''
        action = `ran a shell command${dir}`
      } else {
        action = `used ${event.tool || 'a tool'}`
      }
      break
    case 'ward_allow':
      // Check if this is a one-time pass approval
      if (event.detail && event.detail.endsWith('_allowed_by_pass')) {
        isWardAllow = true
        
        // Parse ward name from detail
        let wardId: string | undefined
        if (event.detail) {
          const match = event.detail.match(/ward:\s*([^\s]+)/)
          wardId = match ? match[1].trim() : undefined
        }
        
        // Look up ward name from manifest if available
        if (wardId && wardManifest && wardManifest.has(wardId)) {
          wardName = wardManifest.get(wardId)
        } else if (wardId) {
          wardName = wardId
        } else {
          wardName = 'unknown ward'
        }
        
        // Extract tool and path from detail
        const toolMatch = event.detail.match(/(\w+)_allowed_by_pass/)
        const tool = toolMatch ? toolMatch[1] : event.tool || 'action'
        const path = event.paths.length > 0 ? event.paths[0] : ''
        
        action = `✅ You approved one write: ${tool} ${path} (pass used)`
      } else {
        // Regular ward allow (not a pass) - hide unless showing internal
        isInternal = true
        action = ''
      }
      break
    case 'ward_block':
      isWardBlock = true
      // Parse ward name from detail: "ward: ward-id Name" or "ward:ward-id Name"
      let wardId: string | undefined
      let wardNameFromDetail: string | undefined
      if (event.detail) {
        // Format: "ward:ward-c44851ba834cb267 Protect deploy scripts"
        const match = event.detail.match(/ward:\s*([^\s]+)\s+(.+)/)
        if (match) {
          wardId = match[1].trim()
          wardNameFromDetail = match[2].trim()
        }
      }
      
      // Check if this is a self-protection block by:
      // 1. Ward ID in detail (case-insensitive "ward:self-protection")
      // 2. Paths under .kiro/, .poltergeist/, or node_modules/@poltergeist/
      // 3. Absolute paths that contain these patterns after repo root stripping
      const isSelfProtectionById = event.detail && /ward:\s*self-protection\b/i.test(event.detail)
      const isSelfProtectionByPath = event.paths.some(p => {
        // Strip repo root if absolute path
        let relPath = p
        if (p.startsWith('/')) {
          // Try to make it relative by stripping common prefixes
          // For now, just check if the path contains the protected patterns
          return p.includes('/.poltergeist/') || 
                 p.includes('/.kiro/hooks/') || 
                 p.includes('/node_modules/@poltergeist/')
        }
        // Repo-relative path
        return relPath.startsWith('.kiro/') || 
               relPath.startsWith('.poltergeist/') || 
               relPath.startsWith('node_modules/@poltergeist/')
      })
      
      const isSelfProtection = isSelfProtectionById || isSelfProtectionByPath
      
      if (isSelfProtection) {
        // Self-protection block: show short session ID and tool
        const sessionShort = event.session.slice(-4)
        const tool = event.tool || 'action'
        const path = event.paths.length > 0 ? event.paths[0] : ''
        action = `Self-protection blocked Kiro ·${sessionShort}: ${tool} ${path}`
        wardName = 'self-protection'
      } else {
        // User ward block: show ward name
        // Prefer name from detail, then manifest lookup, then ID, then unknown
        if (wardNameFromDetail) {
          wardName = wardNameFromDetail
        } else if (wardId && wardManifest && wardManifest.has(wardId)) {
          wardName = wardManifest.get(wardId)
        } else if (wardId) {
          wardName = wardId
        } else {
          wardName = 'unknown ward'
        }
        
        const tool = event.tool || 'action'
        const path = event.paths.length > 0 ? event.paths[0] : ''
        action = `Ward '${wardName}' blocked ${ghost}: ${tool} ${path}`
      }
      break
    case 'subagent_stop':
      action = 'sub-agent finished'
      break
    default:
      // Skip internal events like tool_pre, file_create, file_save, etc.
      action = ''
  }

  return { time, ghost, ghostColor, action, event, isWardBlock, isWardAllow, wardName, isInternal }
}

/**
 * Generate log entries from events up to timestamp (only entries that crossed the playhead)
 */
export function generateLog(
  events: NormalisedEvent[],
  upToTimestamp: number,
  showInternal: boolean = false,
  wardManifest?: Map<string, string>
): LogEntry[] {
  return events
    .filter(e => e.ts <= upToTimestamp)
    .map(e => formatEvent(e, wardManifest))
    .filter(entry => {
      // Always filter out empty actions
      if (entry.action === '') return false
      // Filter internal if showInternal is false
      if (!showInternal && entry.isInternal) return false
      return true
    })
}
