#!/usr/bin/env node

/**
 * Poltergeist Collector
 * poltergeist-hook <TRIGGER> CLI
 * 
 * Reads a single JSON object from stdin, normalizes it via parse(),
 * and appends to .poltergeist/events.jsonl.
 * 
 * Never exits non-zero - on any error, writes to collector-errors.log and exits 0.
 */

import { parse } from '@poltergeist/schema'
import { appendFileSync, mkdirSync, existsSync, readSync } from 'fs'
import { join, dirname } from 'path'

const EVENTS_FILE = '.poltergeist/events.jsonl'
const ERROR_LOG = '.poltergeist/collector-errors.log'

/**
 * Write error to collector-errors.log
 * Privacy: never copy stdin text into the log - only log error class and length
 */
function logError(trigger: string, errorClass: string, inputLength: number): void {
  const timestamp = new Date().toISOString()
  const message = `${timestamp} ${trigger} ${errorClass} inputLength=${inputLength}\n`
  
  try {
    const logPath = join(process.cwd(), ERROR_LOG)
    const dir = dirname(logPath)
    
    // Ensure .poltergeist directory exists
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true })
    }
    
    appendFileSync(logPath, message)
  } catch (e) {
    // If even error logging fails, give up
    // This should never happen in practice
  }
}

/**
 * Main entry point
 */
function main(): void {
  const trigger = process.argv[2] || 'unknown'
  let inputLength = 0
  
  try {
    const cwd = process.cwd()
    
    // Read all stdin - dynamically grow buffer to handle any size
    let buffer = Buffer.alloc(65536)
    let totalBytes = 0
    let bytesRead
    
    while ((bytesRead = readSync(0, buffer, totalBytes, buffer.length - totalBytes, null)) > 0) {
      totalBytes += bytesRead
      
      // If buffer is full, grow it
      if (totalBytes >= buffer.length) {
        const newBuffer = Buffer.alloc(buffer.length * 2)
        buffer.copy(newBuffer)
        buffer = newBuffer
      }
    }
    
    const input = buffer.toString('utf-8', 0, totalBytes).trim()
    inputLength = input.length
    
    // Parse the input JSON
    let rawObj
    try {
      rawObj = JSON.parse(input)
    } catch (e) {
      throw new Error('ParseError')
    }
    
    // Parse the input - cwd from event is used by parse()
    // Use ts * 1000 + counter (safe for ts range [1e12, 4e12])
    const event = parse(rawObj, { lineCounter: 0 })
    
    // seq is already computed by parse() using ts * 1000 + counter
    // No need to recompute
    
    // Build the event path
    const eventsPath = join(cwd, EVENTS_FILE)
    const eventsDir = dirname(eventsPath)
    
    // Ensure .poltergeist directory exists
    if (!existsSync(eventsDir)) {
      mkdirSync(eventsDir, { recursive: true })
    }
    
    // Append the event as a single line
    const line = JSON.stringify(event) + '\n'
    appendFileSync(eventsPath, line)
    
  } catch (error) {
    const errorClass = error instanceof Error ? error.constructor.name : 'UnknownError'
    logError(trigger, errorClass, inputLength)
  } finally {
    // Always exit 0
    process.exit(0)
  }
}

main()