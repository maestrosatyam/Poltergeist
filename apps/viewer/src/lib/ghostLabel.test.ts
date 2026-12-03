import { describe, it, expect } from 'vitest'
import { formatGhostLabel } from './ghostLabel'

describe('formatGhostLabel', () => {
  it('formats real session IDs with last 4 of UUID', () => {
    expect(formatGhostLabel({ id: 'sess_13b18dcf-2b5e-4c3b-80b8-e169017cefc3' }))
      .toBe('Kiro ·efc3')
    
    expect(formatGhostLabel({ id: 'sess_a1b2c3d4-e5f6-7890-abcd-ef1234567890' }))
      .toBe('Kiro ·7890')
  })

  it('formats synthetic session IDs with last 4 of final hex run', () => {
    // "e2e-session" has no hex run >= 4 chars, so use last 4 alphanumeric
    expect(formatGhostLabel({ id: 'e2e-session' }))
      .toBe('Kiro ·sion')
    
    // "test-cafe123abc" has "abc" at end (3 hex chars), so use last 4 alphanumeric
    expect(formatGhostLabel({ id: 'test-cafe123abc' }))
      .toBe('Kiro ·3abc')
    
    // "test-deadbeef" has "deadbeef" at end (8 hex chars >= 4), so use last 4 of hex run
    expect(formatGhostLabel({ id: 'test-deadbeef' }))
      .toBe('Kiro ·beef')
    
    // "my-session-1234abcd" has "1234abcd" at end (8 hex chars >= 4), so use last 4 of hex run
    expect(formatGhostLabel({ id: 'my-session-1234abcd' }))
      .toBe('Kiro ·abcd')
  })

  it('handles agent names in name field', () => {
    expect(formatGhostLabel({ name: 'sess_a1b2c3d4-e5f6-7890-abcd-ef1234567890' }))
      .toBe('Kiro ·7890')
  })

  it('uses custom agent names', () => {
    expect(formatGhostLabel({ name: 'builder', id: 'sub_123' }))
      .toBe('builder')
    
    expect(formatGhostLabel({ name: 'very-long-agent-name-that-exceeds-limit', id: 'sub_123' }))
      .toBe('very-long-agent-')
  })

  it('ignores "main" agent name', () => {
    expect(formatGhostLabel({ name: 'main', id: 'sess_13b18dcf-2b5e-4c3b-80b8-e169017cefc3' }))
      .toBe('Kiro ·efc3')
  })

  it('handles IDs without hex runs', () => {
    // Pure alphanumeric
    expect(formatGhostLabel({ id: 'ABCDEFGH' }))
      .toBe('Kiro ·EFGH')
    
    // With special chars
    expect(formatGhostLabel({ id: 'test-run-xyz' }))
      .toBe('Kiro ·nxyz')
  })

  it('handles short IDs', () => {
    expect(formatGhostLabel({ id: 'abc' }))
      .toBe('abc')
    
    expect(formatGhostLabel({ id: 'x' }))
      .toBe('x')
  })

  it('handles missing ID', () => {
    expect(formatGhostLabel({}))
      .toBe('Kiro')
  })
})
