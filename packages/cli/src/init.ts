/**
 * poltergeist init
 * 
 * Sets up Poltergeist in the current workspace:
 * - Creates .poltergeist/ directory
 * - Writes .kiro/hooks/poltergeist-collector.json (repo-relative paths)
 * - Writes .kiro/hooks/poltergeist-wards.json (self-tests each ward)
 * - Adds .poltergeist/ to .gitignore
 */

import fs from 'fs/promises'
import { existsSync } from 'fs'
import { compileAllWards, selfTestWardHook, type Ward } from '@poltergeist/compiler'

/**
 * Check if collector entry point exists in repo
 */
function checkCollectorExists(): boolean {
  const collectorPath = 'node_modules/@poltergeist/collector/dist/index.js'
  return existsSync(collectorPath)
}

/**
 * Load existing wards from .poltergeist/wards.json
 */
async function loadWards(): Promise<Ward[]> {
  const wardsPath = '.poltergeist/wards.json'
  if (!existsSync(wardsPath)) {
    return []
  }

  try {
    const content = await fs.readFile(wardsPath, 'utf-8')
    const data = JSON.parse(content)
    return data.wards || []
  } catch {
    return []
  }
}

/**
 * Add .poltergeist/* and !.poltergeist/wards.json to .gitignore if not already present.
 * Idempotently migrates bare .poltergeist/ to the two-line pattern.
 */
async function updateGitignore(): Promise<void> {
  const gitignorePath = '.gitignore'
  
  // Check if .gitignore exists
  if (!existsSync(gitignorePath)) {
    await fs.writeFile(gitignorePath, '.poltergeist/*\n!.poltergeist/wards.json\n', 'utf-8')
    return
  }

  // Read existing content
  const content = await fs.readFile(gitignorePath, 'utf-8')
  const lines = content.split('\n')

  // Check what poltergeist-related lines exist
  const hasPoltergeistWildcard = lines.some(line => line.trim() === '.poltergeist/*')
  const hasPoltergeistNegation = lines.some(line => line.trim() === '!.poltergeist/wards.json')
  const hasBarePoltergeist = lines.some(line => 
    line.trim() === '.poltergeist/' || line.trim() === '.poltergeist'
  )

  let newLines = [...lines]

  // If bare .poltergeist or .poltergeist/ exists, replace it with the two-line pattern
  if (hasBarePoltergeist && (!hasPoltergeistWildcard || !hasPoltergeistNegation)) {
    // Find and remove the bare line
    newLines = newLines.filter(line => 
      line.trim() !== '.poltergeist/' && line.trim() !== '.poltergeist'
    )
    
    // Add the two-line pattern at the end (if not already present)
    if (!hasPoltergeistWildcard) {
      newLines.push('.poltergeist/*')
    }
    if (!hasPoltergeistNegation) {
      newLines.push('!.poltergeist/wards.json')
    }
  } else if (!hasBarePoltergeist) {
    // No existing poltergeist entries - add the two-line pattern
    if (!hasPoltergeistWildcard) {
      newLines.push('.poltergeist/*')
    }
    if (!hasPoltergeistNegation) {
      newLines.push('!.poltergeist/wards.json')
    }
  }

  // Write back
  const newContent = newLines.join('\n')
  await fs.writeFile(gitignorePath, newContent, 'utf-8')
}

/**
 * Initialize Poltergeist in the current workspace
 */
export async function init(): Promise<void> {
  console.log('Initializing Poltergeist...')

  // 1. Check that collector is installed
  if (!checkCollectorExists()) {
    console.error('\nError: Poltergeist collector not found.')
    console.error('Fix: npm install poltergeist packages, then rerun init')
    process.exit(1)
  }

  // 2. Create .poltergeist/ directory if it doesn't exist
  if (!existsSync('.poltergeist')) {
    await fs.mkdir('.poltergeist', { recursive: true })
    console.log('✓ Created .poltergeist/ directory')
  } else {
    console.log('✓ .poltergeist/ directory already exists')
  }

  // 3. Ensure .kiro/hooks/ directory exists
  await fs.mkdir('.kiro/hooks', { recursive: true })

  // 4. Create .poltergeist/wards.json if it doesn't exist
  const wardsPath = '.poltergeist/wards.json'
  if (!existsSync(wardsPath)) {
    await fs.writeFile(wardsPath, JSON.stringify({ version: 1, wards: [] }, null, 2) + '\n', 'utf-8')
    console.log('✓ Created .poltergeist/wards.json (empty)')
  } else {
    console.log('✓ .poltergeist/wards.json already exists')
  }

  // 5. Build collector hook file with repo-relative path (hooks run from workspace root)
  const collectorEntry = 'node_modules/@poltergeist/collector/dist/index.js'
  
  const collectorTriggers = [
    'SessionStart',
    'UserPromptSubmit',
    'PreToolUse',
    'PostToolUse',
    'PostFileCreate',
    'PostFileSave',
    'PostFileDelete',
    'SubagentStop',
    'Stop',
    'PreTaskExec',
    'PostTaskExec'
  ]
  
  const collectorHooks = collectorTriggers.map(trigger => {
    const hook: any = {
      name: `poltergeist-${trigger.toLowerCase().replace(/([A-Z])/g, '-$1').replace(/^-/, '')}`,
      trigger,
      action: {
        type: 'command',
        command: `node ${collectorEntry} ${trigger}`
      }
    }
    
    // Add matcher for tool and file events
    if (['PreToolUse', 'PostToolUse', 'PostFileCreate', 'PostFileSave', 'PostFileDelete'].includes(trigger)) {
      hook.matcher = '.*'
    }
    
    return hook
  })

  const collectorHookFile = {
    version: 'v1',
    hooks: collectorHooks
  }

  await fs.writeFile(
    '.kiro/hooks/poltergeist-collector.json',
    JSON.stringify(collectorHookFile, null, 2) + '\n',
    'utf-8'
  )
  console.log('✓ Wrote .kiro/hooks/poltergeist-collector.json')

  // 6. Load existing wards and compile them
  const wards = await loadWards()
  const wardsHookFile = compileAllWards(wards)

  await fs.writeFile(
    '.kiro/hooks/poltergeist-wards.json',
    JSON.stringify(wardsHookFile, null, 2) + '\n',
    'utf-8'
  )

  // 7. Self-test each ward (only if wards exist)
  if (wards.length > 0) {
    const repoRoot = process.cwd()
    const testResult = await selfTestWardHook('.kiro/hooks/poltergeist-wards.json', repoRoot, wards)
    
    if (!testResult.ok) {
      const failedWards = testResult.results
        .filter(r => !r.ok)
        .map(r => `${r.wardId} (exit ${r.exitCode ?? 'null'})`)
        .join(', ')
      
      console.error(`\nError: Ward self-test failed for: ${failedWards}`)
      console.error('Generated ward hooks do not block as expected.')
      process.exit(1)
    }
    
    const plural = wards.length === 1 ? 'ward' : 'wards'
    console.log(`✓ Wrote .kiro/hooks/poltergeist-wards.json (${wards.length} ${plural} verified blocking)`)
  } else {
    console.log('✓ Wrote .kiro/hooks/poltergeist-wards.json (stable --all hook, no wards yet)')
  }

  // 8. Add .poltergeist/ to .gitignore
  await updateGitignore()
  console.log('✓ Updated .gitignore')

  // 9. Print summary
  const plural = wards.length === 1 ? 'ward' : 'wards'
  console.log(`\n✓ Poltergeist initialized: ${collectorTriggers.length} collector triggers, ${wards.length} ${plural}${wards.length > 0 ? ' verified blocking' : ' (stable --all hook ready)'}.`)
  console.log('Hooks will activate on the next Kiro session.')
}
