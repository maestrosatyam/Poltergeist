/**
 * poltergeist doctor
 * 
 * Diagnostic command that checks:
 * - kiro-cli presence and version
 * - hook files have "version": "v1"
 * - collector entry resolves from repo root
 * - collector dry-run appends exactly one line to temp copy
 * - every ward self-tests (exit 2)
 * - workspace is likely trusted
 */

import fs from 'fs/promises'
import { existsSync, readFileSync } from 'fs'
import { execSync, spawn } from 'child_process'
import path from 'path'
import { tmpdir } from 'os'
import { selfTestWardHook, type Ward } from '@poltergeist/compiler'

interface CheckResult {
  name: string
  pass: boolean
  message: string
  fix?: string
}

/**
 * Run all diagnostic checks
 */
export async function doctor(): Promise<void> {
  console.log('Running Poltergeist diagnostics...\n')

  const results: CheckResult[] = []

  // Check 1: kiro-cli presence and version
  results.push(await checkKiroCli())

  // Check 2: collector hook file has "version": "v1"
  results.push(checkCollectorHookVersion())

  // Check 3: wards hook file has "version": "v1"
  results.push(checkWardsHookVersion())

  // Check 4: collector entry resolves
  results.push(checkCollectorEntry())

  // Check 5: collector dry-run appends exactly one line
  results.push(await checkCollectorDryRun())

  // Check 6: every ward self-tests (exit 2)
  results.push(await checkWardsSelfTest())

  // Check 7: workspace is likely trusted
  results.push(checkWorkspaceTrust())

  // Check 8: wards.json not git-ignored if ward hooks exist
  results.push(await checkWardsGitignore())

  // Print results
  console.log('Results:')
  console.log('--------')
  
  let allPass = true
  for (const result of results) {
    const status = result.pass ? '✓ PASS' : '✗ FAIL'
    console.log(`${status} ${result.name}`)
    console.log(`      ${result.message}`)
    if (!result.pass && result.fix) {
      console.log(`      Fix: ${result.fix}`)
    }
    console.log()
    
    if (!result.pass) {
      allPass = false
    }
  }

  if (allPass) {
    console.log('All checks passed!')
    process.exit(0)
  } else {
    console.log('Some checks failed. See above for fixes.')
    process.exit(1)
  }
}

/**
 * Check kiro-cli presence and version
 */
async function checkKiroCli(): Promise<CheckResult> {
  try {
    const output = execSync('kiro-cli --version', { 
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe']
    }).trim()
    
    // Extract version number
    const versionMatch = output.match(/(\d+\.\d+\.\d+)/)
    const version = versionMatch ? versionMatch[1] : 'unknown'
    
    return {
      name: 'kiro-cli presence',
      pass: true,
      message: `Found kiro-cli version ${version}`
    }
  } catch {
    return {
      name: 'kiro-cli presence',
      pass: false,
      message: 'kiro-cli not found on PATH',
      fix: 'Install kiro-cli: npm install -g kiro-cli'
    }
  }
}

/**
 * Check collector hook file has "version": "v1"
 */
function checkCollectorHookVersion(): CheckResult {
  const hookPath = '.kiro/hooks/poltergeist-collector.json'
  
  if (!existsSync(hookPath)) {
    return {
      name: 'collector hook version',
      pass: false,
      message: 'Collector hook file not found',
      fix: 'Run: poltergeist init'
    }
  }

  try {
    const content = readFileSync(hookPath, 'utf-8')
    const parsed = JSON.parse(content)
    
    if (parsed.version === 'v1') {
      return {
        name: 'collector hook version',
        pass: true,
        message: 'Collector hook has version "v1"'
      }
    } else {
      return {
        name: 'collector hook version',
        pass: false,
        message: `Collector hook has version "${parsed.version || 'missing'}"`,
        fix: 'Run: poltergeist init'
      }
    }
  } catch (err) {
    return {
      name: 'collector hook version',
      pass: false,
      message: `Failed to parse collector hook: ${err}`,
      fix: 'Run: poltergeist init'
    }
  }
}

/**
 * Check wards hook file has "version": "v1"
 */
function checkWardsHookVersion(): CheckResult {
  const hookPath = '.kiro/hooks/poltergeist-wards.json'
  
  if (!existsSync(hookPath)) {
    return {
      name: 'wards hook version',
      pass: false,
      message: 'Wards hook file not found',
      fix: 'Run: poltergeist init'
    }
  }

  try {
    const content = readFileSync(hookPath, 'utf-8')
    const parsed = JSON.parse(content)
    
    if (parsed.version === 'v1') {
      return {
        name: 'wards hook version',
        pass: true,
        message: 'Wards hook has version "v1"'
      }
    } else {
      return {
        name: 'wards hook version',
        pass: false,
        message: `Wards hook has version "${parsed.version || 'missing'}"`,
        fix: 'Run: poltergeist init'
      }
    }
  } catch (err) {
    return {
      name: 'wards hook version',
      pass: false,
      message: `Failed to parse wards hook: ${err}`,
      fix: 'Run: poltergeist init'
    }
  }
}

/**
 * Check collector entry resolves from repo root
 */
function checkCollectorEntry(): CheckResult {
  const collectorPath = 'node_modules/@poltergeist/collector/dist/index.js'
  
  if (existsSync(collectorPath)) {
    return {
      name: 'collector entry',
      pass: true,
      message: 'Collector entry point exists'
    }
  } else {
    return {
      name: 'collector entry',
      pass: false,
      message: 'Collector entry point not found',
      fix: 'Run: npm install'
    }
  }
}

/**
 * Check collector dry-run appends exactly one line
 */
async function checkCollectorDryRun(): Promise<CheckResult> {
  const collectorPath = 'node_modules/@poltergeist/collector/dist/index.js'
  
  if (!existsSync(collectorPath)) {
    return {
      name: 'collector dry-run',
      pass: false,
      message: 'Collector not found, cannot test',
      fix: 'Run: npm install'
    }
  }

  // Create temp directory with a copy of events.jsonl
  const tempDir = path.join(tmpdir(), `poltergeist-doctor-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  
  try {
    await fs.mkdir(tempDir, { recursive: true })
    const tempPoltergeistDir = path.join(tempDir, '.poltergeist')
    await fs.mkdir(tempPoltergeistDir, { recursive: true })
    
    const tempEventsPath = path.join(tempPoltergeistDir, 'events.jsonl')
    
    // Create empty events file
    await fs.writeFile(tempEventsPath, '', 'utf-8')
    
    // Count lines before
    const beforeContent = await fs.readFile(tempEventsPath, 'utf-8')
    const beforeLines = beforeContent.split('\n').filter(l => l.trim().length > 0).length
    
    // Create synthetic event
    const syntheticEvent = JSON.stringify({
      hook_event_name: 'SessionStart',
      session_id: 'doctor-test',
      cwd: tempDir
    })
    
    // Run collector
    const exitCode = await new Promise<number | null>((resolve) => {
      const proc = spawn('node', [path.resolve(collectorPath), 'SessionStart'], {
        cwd: tempDir,
        stdio: ['pipe', 'pipe', 'pipe']
      })
      
      proc.stdin.write(syntheticEvent)
      proc.stdin.end()
      
      proc.on('close', (code) => {
        resolve(code)
      })
      
      proc.on('error', () => {
        resolve(null)
      })
      
      // Timeout after 5 seconds
      setTimeout(() => {
        proc.kill()
        resolve(null)
      }, 5000)
    })
    
    if (exitCode !== 0) {
      return {
        name: 'collector dry-run',
        pass: false,
        message: `Collector exited with code ${exitCode ?? 'null'} (expected 0)`,
        fix: 'Check collector installation'
      }
    }
    
    // Count lines after
    const afterContent = await fs.readFile(tempEventsPath, 'utf-8')
    const afterLines = afterContent.split('\n').filter(l => l.trim().length > 0).length
    
    const addedLines = afterLines - beforeLines
    
    if (addedLines === 1) {
      return {
        name: 'collector dry-run',
        pass: true,
        message: 'Collector appends exactly one line'
      }
    } else {
      return {
        name: 'collector dry-run',
        pass: false,
        message: `Collector appended ${addedLines} lines (expected 1)`,
        fix: 'Check collector implementation'
      }
    }
  } catch (err) {
    return {
      name: 'collector dry-run',
      pass: false,
      message: `Dry-run failed: ${err}`,
      fix: 'Check collector installation'
    }
  } finally {
    // Clean up temp directory
    try {
      await fs.rm(tempDir, { recursive: true, force: true })
    } catch {
      // Ignore cleanup errors
    }
  }
}

/**
 * Check every ward self-tests (exit 2) with the stable --all hook
 */
async function checkWardsSelfTest(): Promise<CheckResult> {
  const wardsPath = '.poltergeist/wards.json'
  const hookPath = '.kiro/hooks/poltergeist-wards.json'
  
  if (!existsSync(hookPath)) {
    return {
      name: 'wards self-test',
      pass: false,
      message: 'Ward hook file missing',
      fix: 'Run: poltergeist init'
    }
  }

  try {
    // Check if hook command ends with --all (may have fail-closed wrapper after)
    const hookContent = readFileSync(hookPath, 'utf-8')
    const hookFile = JSON.parse(hookContent)
    
    if (!hookFile.hooks || hookFile.hooks.length === 0) {
      return {
        name: 'wards self-test',
        pass: false,
        message: 'Ward hook file has no hooks',
        fix: 'Run: poltergeist init'
      }
    }
    
    const command = hookFile.hooks[0].action?.command || ''
    // Check if --all appears in the command (not just at the end, since there may be a fail-closed wrapper)
    if (!command.includes('--all')) {
      return {
        name: 'wards self-test',
        pass: false,
        message: `Ward hook command does not contain --all (found: "${command}")`,
        fix: 'Run: poltergeist init to upgrade to stable --all hook'
      }
    }
    
    // Load wards
    if (!existsSync(wardsPath)) {
      return {
        name: 'wards self-test',
        pass: true,
        message: 'No wards configured yet (stable --all hook ready)'
      }
    }
    
    const wardsContent = readFileSync(wardsPath, 'utf-8')
    const wardsData = JSON.parse(wardsContent)
    const wards: Ward[] = wardsData.wards || []
    
    if (wards.length === 0) {
      return {
        name: 'wards self-test',
        pass: true,
        message: 'No wards configured yet (stable --all hook ready)'
      }
    }

    const repoRoot = process.cwd()
    const testResult = await selfTestWardHook(hookPath, repoRoot, wards)
    
    if (testResult.ok) {
      return {
        name: 'wards self-test',
        pass: true,
        message: `All ${wards.length} wards block correctly with stable --all hook`
      }
    } else {
      const failedWards = testResult.results
        .filter(r => !r.ok)
        .map(r => `${r.wardId} (exit ${r.exitCode ?? 'null'})`)
        .join(', ')
      
      return {
        name: 'wards self-test',
        pass: false,
        message: `Wards do not block: ${failedWards}`,
        fix: 'Run: poltergeist init'
      }
    }
  } catch (err) {
    return {
      name: 'wards self-test',
      pass: false,
      message: `Self-test failed: ${err}`,
      fix: 'Run: poltergeist init'
    }
  }
}

/**
 * Check workspace trust
 */
function checkWorkspaceTrust(): CheckResult {
  // We can't directly check if the workspace is trusted, but we can explain the requirement
  return {
    name: 'workspace trust',
    pass: true,
    message: 'Workspace hooks require --trust-workspace flag for headless runs (kiro-cli --v3 --trust-workspace ...)'
  }
}

/**
 * Check wards.json is not git-ignored when ward hooks exist
 */
async function checkWardsGitignore(): Promise<CheckResult> {
  const wardsHookPath = '.kiro/hooks/poltergeist-wards.json'
  const wardsPath = '.poltergeist/wards.json'
  
  // If no ward hook file exists, skip
  if (!existsSync(wardsHookPath)) {
    return {
      name: 'wards git-tracking',
      pass: true,
      message: 'No ward hooks configured (skip)'
    }
  }

  try {
    // Check if ward hook has any actual hooks
    const hookContent = readFileSync(wardsHookPath, 'utf-8')
    const hookFile = JSON.parse(hookContent)
    const hasHooks = hookFile.hooks && hookFile.hooks.length > 0
    
    if (!hasHooks) {
      return {
        name: 'wards git-tracking',
        pass: true,
        message: 'No ward hooks configured (skip)'
      }
    }
    
    // Check if wards.json exists
    if (!existsSync(wardsPath)) {
      return {
        name: 'wards git-tracking',
        pass: false,
        message: 'Ward hooks exist but .poltergeist/wards.json is missing',
        fix: 'Run: poltergeist init'
      }
    }
    
    // Check if wards.json is git-ignored
    try {
      execSync(`git check-ignore -q ${wardsPath}`, {
        stdio: ['pipe', 'pipe', 'pipe']
      })
      
      // Exit code 0 means file is ignored
      return {
        name: 'wards git-tracking',
        pass: false,
        message: '.poltergeist/wards.json is git-ignored but ward hooks exist. Ward definitions must travel with the repo.',
        fix: 'Run: poltergeist init (will update .gitignore to track wards.json)'
      }
    } catch (error: any) {
      // Exit code 1 means file is NOT ignored - check if it's tracked
      if (error.status === 1) {
        // Check if file is tracked in git
        try {
          const lsOutput = execSync(`git ls-files ${wardsPath}`, {
            stdio: ['pipe', 'pipe', 'pipe'],
            encoding: 'utf-8'
          }).trim()
          
          if (lsOutput) {
            return {
              name: 'wards git-tracking',
              pass: true,
              message: '.poltergeist/wards.json is tracked by git'
            }
          } else {
            return {
              name: 'wards git-tracking',
              pass: true,
              message: '.poltergeist/wards.json is not ignored; commit it'
            }
          }
        } catch {
          return {
            name: 'wards git-tracking',
            pass: true,
            message: '.poltergeist/wards.json is not ignored; commit it'
          }
        }
      }
      
      // Exit code 128 likely means not a git repo
      if (error.status === 128) {
        return {
          name: 'wards git-tracking',
          pass: true,
          message: 'Not a git repository (skip git-ignore check)'
        }
      }
      
      // Other errors - treat as pass with warning
      return {
        name: 'wards git-tracking',
        pass: true,
        message: 'Could not check git status (non-critical)'
      }
    }
  } catch (err) {
    return {
      name: 'wards git-tracking',
      pass: false,
      message: `Failed to check ward git-tracking: ${err}`,
      fix: 'Run: poltergeist init'
    }
  }
}
