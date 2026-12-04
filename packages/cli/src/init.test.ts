/**
 * Tests for poltergeist init
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs/promises'
import { existsSync, writeFileSync, mkdirSync } from 'fs'
import path from 'path'
import { execSync } from 'child_process'
import { tmpdir } from 'os'

// Helper to create a temporary test directory with node_modules symlink
async function createTempDir(): Promise<string> {
  const tempPath = path.join(tmpdir(), `poltergeist-init-test-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  await fs.mkdir(tempPath, { recursive: true })
  
  // Create a minimal package.json
  await fs.writeFile(
    path.join(tempPath, 'package.json'),
    JSON.stringify({ name: 'test-workspace' }, null, 2),
    'utf-8'
  )
  
  // Create node_modules directory structure for collector
  const nodeModulesPath = path.join(tempPath, 'node_modules', '@poltergeist')
  await fs.mkdir(nodeModulesPath, { recursive: true })
  
  // Create collector package directory
  const collectorPath = path.join(nodeModulesPath, 'collector')
  await fs.mkdir(collectorPath, { recursive: true })
  
  // Create dist/index.js
  const distPath = path.join(collectorPath, 'dist')
  await fs.mkdir(distPath, { recursive: true })
  await fs.writeFile(
    path.join(distPath, 'index.js'),
    '// Mock collector\nprocess.exit(0);',
    'utf-8'
  )
  
  return tempPath
}

// Helper to clean up a directory
async function cleanupDir(dir: string): Promise<void> {
  try {
    await fs.rm(dir, { recursive: true, force: true })
  } catch {
    // Ignore errors
  }
}

// Helper to run CLI commands
function runCli(cwd: string, args: string[]): { stdout: string; stderr: string; exitCode: number } {
  try {
    const stdout = execSync(`node ${path.resolve('dist/index.js')} ${args.join(' ')}`, {
      cwd,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe']
    })
    return { stdout, stderr: '', exitCode: 0 }
  } catch (error: any) {
    return {
      stdout: error.stdout?.toString() || '',
      stderr: error.stderr?.toString() || '',
      exitCode: error.status || 1
    }
  }
}

describe('poltergeist init', () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await createTempDir()
  })

  afterEach(async () => {
    await cleanupDir(testDir)
  })

  it('should use repo-relative paths in collector hooks', async () => {
    runCli(testDir, ['init'])
    
    const hookFilePath = path.join(testDir, '.kiro/hooks/poltergeist-collector.json')
    const content = await fs.readFile(hookFilePath, 'utf-8')
    const hookFile = JSON.parse(content)
    
    // Check that all commands use repo-relative paths
    for (const hook of hookFile.hooks) {
      const command = hook.action.command
      expect(command).toContain('node_modules/@poltergeist/collector/dist/index.js')
      expect(command).not.toMatch(/^node\s+\//) // No absolute paths starting with /
      expect(command).not.toContain(process.env.HOME || '/home/') // No home directory paths
    }
  })

  it('should exit with error if collector is not installed', async () => {
    // Remove the collector
    await fs.rm(path.join(testDir, 'node_modules'), { recursive: true, force: true })
    
    const result = runCli(testDir, ['init'])
    
    expect(result.exitCode).toBe(1)
    expect(result.stderr || result.stdout).toContain('Poltergeist collector not found')
    expect(result.stderr || result.stdout).toContain('npm install')
  })

  it('should not write hooks if collector is missing', async () => {
    // Remove the collector
    await fs.rm(path.join(testDir, 'node_modules'), { recursive: true, force: true })
    
    runCli(testDir, ['init'])
    
    const hookFilePath = path.join(testDir, '.kiro/hooks/poltergeist-collector.json')
    expect(existsSync(hookFilePath)).toBe(false)
  })

  it('should print summary with collector trigger count and stable hook message', async () => {
    const result = runCli(testDir, ['init'])
    
    expect(result.stdout).toContain('collector triggers')
    expect(result.stdout).toContain('stable --all hook')
    expect(result.stdout).toMatch(/\d+ collector triggers/)
    expect(result.stdout).toMatch(/\d+ wards.*stable --all hook/)
  })

  it('should regenerate and self-test ward hooks if wards exist', async () => {
    // First init
    runCli(testDir, ['init'])
    
    // Create a ward manually
    const wardsPath = path.join(testDir, '.poltergeist/wards.json')
    const wardsData = {
      version: 1,
      wards: [
        {
          id: 'test-ward',
          name: 'Test Ward',
          paths: ['src/']
        }
      ]
    }
    await fs.writeFile(wardsPath, JSON.stringify(wardsData, null, 2), 'utf-8')
    
    // Create a mock ward binary that blocks (exit 2)
    const wardNodeModules = path.join(testDir, 'node_modules', '@poltergeist', 'ward', 'dist')
    await fs.mkdir(wardNodeModules, { recursive: true })
    await fs.writeFile(
      path.join(wardNodeModules, 'bin.js'),
      `#!/usr/bin/env node
// Mock ward that always blocks
process.stderr.write("Blocked by ward 'test-ward': write under src/ is not allowed. Ask the user.\\n");
process.exit(2);`,
      'utf-8'
    )
    
    // Run init again - should regenerate and self-test
    const result = runCli(testDir, ['init'])
    
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('1 ward verified blocking')
  })

  it('should exit with error if ward self-test fails', async () => {
    // First init
    runCli(testDir, ['init'])
    
    // Create a ward manually
    const wardsPath = path.join(testDir, '.poltergeist/wards.json')
    const wardsData = {
      version: 1,
      wards: [
        {
          id: 'broken-ward',
          name: 'Broken Ward',
          paths: ['src/']
        }
      ]
    }
    await fs.writeFile(wardsPath, JSON.stringify(wardsData, null, 2), 'utf-8')
    
    // Create a mock ward binary that DOES NOT block (exit 0)
    const wardNodeModules = path.join(testDir, 'node_modules', '@poltergeist', 'ward', 'dist')
    await fs.mkdir(wardNodeModules, { recursive: true })
    await fs.writeFile(
      path.join(wardNodeModules, 'bin.js'),
      `#!/usr/bin/env node
// Mock ward that FAILS to block
process.exit(0);`,
      'utf-8'
    )
    
    // Run init again - should fail self-test
    const result = runCli(testDir, ['init'])
    
    expect(result.exitCode).toBe(1)
    expect(result.stderr || result.stdout).toContain('Ward self-test failed')
    expect(result.stderr || result.stdout).toContain('broken-ward')
  })

  it('should write all required collector triggers', async () => {
    runCli(testDir, ['init'])
    
    const hookFilePath = path.join(testDir, '.kiro/hooks/poltergeist-collector.json')
    const content = await fs.readFile(hookFilePath, 'utf-8')
    const hookFile = JSON.parse(content)
    
    const expectedTriggers = [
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
    
    const actualTriggers = hookFile.hooks.map((h: any) => h.trigger)
    
    for (const trigger of expectedTriggers) {
      expect(actualTriggers).toContain(trigger)
    }
  })

  it('should write matchers for tool and file events', async () => {
    runCli(testDir, ['init'])
    
    const hookFilePath = path.join(testDir, '.kiro/hooks/poltergeist-collector.json')
    const content = await fs.readFile(hookFilePath, 'utf-8')
    const hookFile = JSON.parse(content)
    
    const toolHooks = hookFile.hooks.filter((h: any) => 
      ['PreToolUse', 'PostToolUse', 'PostFileCreate', 'PostFileSave', 'PostFileDelete'].includes(h.trigger)
    )
    
    for (const hook of toolHooks) {
      expect(hook.matcher).toBe('.*')
    }
  })

  it('should write .poltergeist/* and !.poltergeist/wards.json to .gitignore', async () => {
    runCli(testDir, ['init'])
    
    const gitignorePath = path.join(testDir, '.gitignore')
    expect(existsSync(gitignorePath)).toBe(true)
    
    const content = await fs.readFile(gitignorePath, 'utf-8')
    const lines = content.split('\n').map(l => l.trim())
    
    expect(lines).toContain('.poltergeist/*')
    expect(lines).toContain('!.poltergeist/wards.json')
  })

  it('should migrate bare .poltergeist/ to two-line pattern', async () => {
    // Create .gitignore with bare .poltergeist/
    const gitignorePath = path.join(testDir, '.gitignore')
    await fs.writeFile(gitignorePath, 'node_modules/\n.poltergeist/\n*.log\n', 'utf-8')
    
    runCli(testDir, ['init'])
    
    const content = await fs.readFile(gitignorePath, 'utf-8')
    const lines = content.split('\n').map(l => l.trim())
    
    // Should have the two-line pattern
    expect(lines).toContain('.poltergeist/*')
    expect(lines).toContain('!.poltergeist/wards.json')
    
    // Should NOT have the bare line anymore
    expect(lines).not.toContain('.poltergeist/')
    expect(lines).not.toContain('.poltergeist')
    
    // Should preserve other lines
    expect(lines).toContain('node_modules/')
    expect(lines).toContain('*.log')
  })

  it('should be idempotent when two-line pattern already exists', async () => {
    // Create .gitignore with the two-line pattern
    const gitignorePath = path.join(testDir, '.gitignore')
    const initialContent = 'node_modules/\n.poltergeist/*\n!.poltergeist/wards.json\n*.log\n'
    await fs.writeFile(gitignorePath, initialContent, 'utf-8')
    
    runCli(testDir, ['init'])
    
    const content = await fs.readFile(gitignorePath, 'utf-8')
    const lines = content.split('\n').filter(l => l.trim().length > 0)
    
    // Should still have exactly one of each
    const wildcardCount = lines.filter(l => l.trim() === '.poltergeist/*').length
    const negationCount = lines.filter(l => l.trim() === '!.poltergeist/wards.json').length
    
    expect(wildcardCount).toBe(1)
    expect(negationCount).toBe(1)
  })
})
