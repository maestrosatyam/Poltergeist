/**
 * Shared ghost/agent label formatting logic
 * Returns "Kiro ·<suffix>" for session IDs, or the agent name if present
 * 
 * Label format: "Kiro · <last 4 characters of the final hex run if >= 4, else last 4 alphanumeric>"
 * Real session IDs (sess_<uuid>) follow the pattern already (last 4 of UUID).
 */
export function formatGhostLabel(agent: { name?: string; id?: string; kind?: string }): string {
  // Check both id and name fields since reducer might put session in either
  const rawId = agent.id || agent.name
  
  if (!rawId) {
    return 'Kiro'
  }
  
  // For session IDs (sess_xxx format), extract last 4 hex chars of UUID
  if (rawId.startsWith('sess_')) {
    const suffix = rawId.slice(-4)
    return `Kiro ·${suffix}`
  }
  
  // If agent has a custom name (not "main", not a session ID), use it (but limit length)
  if (agent.name && agent.name !== 'main' && !agent.name.startsWith('sess_')) {
    return agent.name.length > 16 ? agent.name.substring(0, 16) : agent.name
  }
  
  // For other IDs: extract last 4 chars of the final hex run if >= 4 chars, else last 4 alphanumeric
  const hexRunMatch = rawId.match(/[0-9a-f]{4,}$/i)
  if (hexRunMatch) {
    const hexRun = hexRunMatch[0]
    const suffix = hexRun.slice(-4)
    return `Kiro ·${suffix}`
  }
  
  // Fall back to last 4 alphanumeric characters
  const alnumOnly = rawId.replace(/[^a-zA-Z0-9]/g, '')
  if (alnumOnly.length >= 4) {
    const suffix = alnumOnly.slice(-4)
    return `Kiro ·${suffix}`
  }
  
  // Last resort: use the whole ID if short
  return rawId.length <= 8 ? rawId : `Kiro ·${rawId.slice(-4)}`
}
