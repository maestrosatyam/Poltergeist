/**
 * poltergeist ward rm <id>
 * 
 * Removes a ward by ID.
 * Self-protection paths remain protected even with zero user wards.
 */

import fs from 'fs/promises'
import { existsSync } from 'fs'
import { compileAllWards } from '@poltergeist/compiler'

interface Ward {
  id: string
  name: string
  paths: string[]
}

/**
 * Load wards from .poltergeist/wards.json
 */
async function loadWards(): Promise<Ward[]> {
  const wardsPath = '.poltergeist/wards.json'
  
  if (!existsSync(wardsPath)) {
    return []
  }
  
  try {
    const content = await fs.readFile(wardsPath, 'utf8')
    const data = JSON.parse(content)
    
    if (!data || typeof data !== 'object' || !Array.isArray(data.wards)) {
      throw new Error('Invalid wards.json structure')
    }
    
    return data.wards
  } catch (err) {
    throw new Error(`Failed to read wards.json: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * Save wards and regenerate hook file
 */
async function saveWards(wards: Ward[]): Promise<void> {
  // Ensure directories exist
  if (!existsSync('.poltergeist')) {
    await fs.mkdir('.poltergeist', { recursive: true })
  }
  if (!existsSync('.kiro/hooks')) {
    await fs.mkdir('.kiro/hooks', { recursive: true })
  }
  
  // Compile hook file
  const hookFile = compileAllWards(wards)
  
  // Write both files atomically
  const wardsPath = '.poltergeist/wards.json'
  const wardsTempPath = '.poltergeist/wards.json.tmp'
  const hookPath = '.kiro/hooks/poltergeist-wards.json'
  const hookTempPath = '.kiro/hooks/poltergeist-wards.json.tmp'
  
  try {
    await fs.writeFile(
      wardsTempPath,
      JSON.stringify({ version: 1, wards }, null, 2) + '\n',
      'utf8'
    )
    
    await fs.writeFile(
      hookTempPath,
      JSON.stringify(hookFile, null, 2) + '\n',
      'utf8'
    )
    
    // Atomic renames
    await fs.rename(wardsTempPath, wardsPath)
    await fs.rename(hookTempPath, hookPath)
  } catch (err) {
    // Clean up temp files on error
    try {
      if (existsSync(wardsTempPath)) {
        await fs.unlink(wardsTempPath)
      }
      if (existsSync(hookTempPath)) {
        await fs.unlink(hookTempPath)
      }
    } catch {
      // Ignore cleanup errors
    }
    throw err
  }
}

/**
 * Remove a ward by ID
 */
export async function removeWard(wardId: string): Promise<void> {
  const wards = await loadWards()
  
  const wardIndex = wards.findIndex(w => w.id === wardId)
  
  if (wardIndex === -1) {
    console.error(`Error: Ward '${wardId}' not found`)
    process.exit(1)
  }
  
  const removedWard = wards[wardIndex]
  wards.splice(wardIndex, 1)
  
  await saveWards(wards)
  
  console.log(`✓ Removed ward '${removedWard.id}' (${removedWard.name})`)
  
  if (wards.length === 0) {
    console.log('  No user wards remaining. Self-protection paths are still protected.')
  }
}
