/**
 * Tests for live mode detection from meta tag
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'

describe('Live mode detection', () => {
  let originalDocument: Document

  beforeEach(() => {
    // Store original document
    originalDocument = document
  })

  afterEach(() => {
    // Clean up any meta tags we added
    const liveMetaList = document.querySelectorAll('meta[name="poltergeist-live"]')
    liveMetaList.forEach(meta => meta.remove())
    const tokenMetaList = document.querySelectorAll('meta[name="poltergeist-token"]')
    tokenMetaList.forEach(meta => meta.remove())
  })

  it('should detect live mode when meta tag is present with value "1"', () => {
    // Create the meta tag
    const meta = document.createElement('meta')
    meta.name = 'poltergeist-live'
    meta.content = '1'
    document.head.appendChild(meta)

    // Check detection logic
    const liveMeta = document.querySelector<HTMLMetaElement>('meta[name="poltergeist-live"]')
    const isLiveMode = liveMeta?.content === '1'

    expect(isLiveMode).toBe(true)
  })

  it('should not detect live mode when meta tag is absent', () => {
    // No meta tag added

    // Check detection logic
    const liveMeta = document.querySelector<HTMLMetaElement>('meta[name="poltergeist-live"]')
    const isLiveMode = liveMeta?.content === '1'

    expect(isLiveMode).toBe(false)
  })

  it('should not detect live mode when meta tag has wrong value', () => {
    // Create the meta tag with wrong value
    const meta = document.createElement('meta')
    meta.name = 'poltergeist-live'
    meta.content = '0'
    document.head.appendChild(meta)

    // Check detection logic
    const liveMeta = document.querySelector<HTMLMetaElement>('meta[name="poltergeist-live"]')
    const isLiveMode = liveMeta?.content === '1'

    expect(isLiveMode).toBe(false)
  })

  it('should extract token from meta tag', () => {
    // Create the token meta tag
    const meta = document.createElement('meta')
    meta.name = 'poltergeist-token'
    meta.content = 'test-token-abc123'
    document.head.appendChild(meta)

    // Check extraction logic
    const tokenMeta = document.querySelector<HTMLMetaElement>('meta[name="poltergeist-token"]')
    const token = tokenMeta?.content || null

    expect(token).toBe('test-token-abc123')
  })

  it('should return null when token meta is absent', () => {
    // No token meta tag

    // Check extraction logic
    const tokenMeta = document.querySelector<HTMLMetaElement>('meta[name="poltergeist-token"]')
    const token = tokenMeta?.content || null

    expect(token).toBe(null)
  })
})
