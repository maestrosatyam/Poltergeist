/**
 * poltergeist ward list
 * 
 * Lists all configured wards.
 */

import fs from 'fs/promises'
import { existsSync } from 'fs'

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
 * List all configured wards
 */
export async function listWards(): Promise<void> {
  const wards = await loadWards()
  
  if (wards.length === 0) {
    console.log('No wards configured.')
    console.log('Use the watch server or MCP to add wards.')
    return
  }
  
  console.log(`${wards.length} ward(s) configured:\n`)
  
  for (const ward of wards) {
    console.log(`Ward: ${ward.id}`)
    console.log(`  Name:  ${ward.name}`)
    console.log(`  Paths: ${ward.paths.join(', ')}`)
    console.log()
  }
}
