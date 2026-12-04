/**
 * Tests for poltergeist doctor
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { execSync } from 'child_process'
import { tmpdir } from 'os'

// Helper to create a temporary test directory with node_modules
async function createTempDir(): Promise<string> {
  const tempPath = path.join(tmpdir(), `poltergeist-doctor-test-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  await fs.mkdir(tempPath, { recursive: true })
  
  // Create a minimal package.json
  await fs.writeFile(
    path.join(tempPath, 'package.json'),
    JSON.stringify({ name: 'test-workspace' }, null, 2),
    'utf-8'
  )
  
  return tempPath
}

// Helper to set up full poltergeist environment
async function setupPoltergeist(dir: string): Promise<void> {
  // Create node_modules structure
  const collectorPath = path.join(dir, 'node_modules', '@poltergeist', 'collector', 'dist')
  await fs.mkdir(collectorPath, { recursive: true })
  
  // Create a working collector
  await fs.writeFile(
    path.join(collectorPath, 'index.js'),
    `#!/usr/bin/env node
const fs = require('fs');
const data = JSON.parse(require('fs').readFileSync(0, 'utf-8'));
const event = { v: 1, ts: Date.now(), source: 'hook', session: data.session_id || 'test', agent: { kind: 'main' }, kind: 'session_start', paths: [] };
fs.mkdirSync('.poltergeist', { recursive: true });
fs.appendFileSync('.poltergeist/events.jsonl', JSON.stringify(event) + '\\n');
process.exit(0);`,
    'utf-8'
  )
  
  // Create .poltergeist directory
  await fs.mkdir(path.join(dir, '.poltergeist'), { recursive: true })
  
  // Create .kiro/hooks directory
  await fs.mkdir(path.join(dir, '.kiro/hooks'), { recursive: true })
  
  // Create collector hook file
  const collectorHook = {
    version: 'v1',
    hooks: [
      {
        name: 'poltergeist-session-start',
        trigger: 'SessionStart',
        action: {
          type: 'command',
          command: 'node node_modules/@poltergeist/collector/dist/index.js SessionStart'
        }
      }
    ]
  }
  await fs.writeFile(
    path.join(dir, '.kiro/hooks/poltergeist-collector.json'),
    JSON.stringify(collectorHook, null, 2),
    'utf-8'
  )
  
  // Create empty wards hook file
  const wardsHook = {
    version: 'v1',
    hooks: []
  }
  await fs.writeFile(
    path.join(dir, '.kiro/hooks/poltergeist-wards.json'),
    JSON.stringify(wardsHook, null, 2),
    'utf-8'
  )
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

describe('poltergeist doctor', () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await createTempDir()
  })

  afterEach(async () => {
    await cleanupDir(testDir)
  })

  it('should check kiro-cli presence', async () => {
    await setupPoltergeist(testDir)
    
    const result = runCli(testDir, ['doctor'])
    
    expect(result.stdout).toContain('kiro-cli presence')
    // Should either pass or fail with a helpful message
    if (result.stdout.includes('✓ PASS')) {
      expect(result.stdout).toContain('Found kiro-cli version')
    } else {
      expect(result.stdout).toContain('kiro-cli not found')
      expect(result.stdout).toContain('npm install -g kiro-cli')
    }
  })

  it('should check collector hook version', async () => {
    await setupPoltergeist(testDir)
    
    const result = runCli(testDir, ['doctor'])
    
    expect(result.stdout).toContain('collector hook version')
    expect(result.stdout).toContain('✓ PASS')
    expect(result.stdout).toContain('version "v1"')
  })

  it('should fail if collector hook has wrong version', async () => {
    await setupPoltergeist(testDir)
    
    // Write wrong version
    const badHook = { version: 'v0', hooks: [] }
    await fs.writeFile(
      path.join(testDir, '.kiro/hooks/poltergeist-collector.json'),
      JSON.stringify(badHook, null, 2),
      'utf-8'
    )
    
    const result = runCli(testDir, ['doctor'])
    
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('collector hook version')
    expect(result.stdout).toContain('✗ FAIL')
    expect(result.stdout).toContain('poltergeist init')
  })

  it('should check wards hook version', async () => {
    await setupPoltergeist(testDir)
    
    const result = runCli(testDir, ['doctor'])
    
    expect(result.stdout).toContain('wards hook version')
    expect(result.stdout).toContain('✓ PASS')
  })

  it('should check collector entry resolves', async () => {
    await setupPoltergeist(testDir)
    
    const result = runCli(testDir, ['doctor'])
    
    expect(result.stdout).toContain('collector entry')
    expect(result.stdout).toContain('✓ PASS')
  })

  it('should fail if collector entry is missing', async () => {
    await setupPoltergeist(testDir)
    
    // Remove collector
    await fs.rm(path.join(testDir, 'node_modules'), { recursive: true, force: true })
    
    const result = runCli(testDir, ['doctor'])
    
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('collector entry')
    expect(result.stdout).toContain('✗ FAIL')
    expect(result.stdout).toContain('npm install')
  })

  it('should check collector dry-run appends exactly one line', async () => {
    await setupPoltergeist(testDir)
    
    const result = runCli(testDir, ['doctor'])
    
    expect(result.stdout).toContain('collector dry-run')
    expect(result.stdout).toContain('✓ PASS')
    expect(result.stdout).toContain('exactly one line')
  })

  it('should check wards self-test', async () => {
    await setupPoltergeist(testDir)
    
    const result = runCli(testDir, ['doctor'])
    
    expect(result.stdout).toContain('wards self-test')
    expect(result.stdout).toContain('✓ PASS')
  })

  it('should verify blocking wards', async () => {
    await setupPoltergeist(testDir)
    
    // Add a ward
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
    await fs.writeFile(
      path.join(testDir, '.poltergeist/wards.json'),
      JSON.stringify(wardsData, null, 2),
      'utf-8'
    )
    
    // Create a mock ward binary that blocks
    const wardPath = path.join(testDir, 'node_modules', '@poltergeist', 'ward', 'dist')
    await fs.mkdir(wardPath, { recursive: true })
    await fs.writeFile(
      path.join(wardPath, 'bin.js'),
      `#!/usr/bin/env node
process.stderr.write("Blocked by ward 'test-ward': write under src/ is not allowed. Ask the user.\\n");
process.exit(2);`,
      'utf-8'
    )
    
    // Update wards hook to use --all mode
    const wardsHook = {
      version: 'v1',
      hooks: [
        {
          name: 'poltergeist-ward-all',
          trigger: 'PreToolUse',
          matcher: '^(fs_write|fs_append|str_replace|delete_file|execute_bash)$',
          action: {
            type: 'command',
            command: 'node node_modules/@poltergeist/ward/dist/bin.js --all'
          },
          timeout: 10000
        }
      ]
    }
    await fs.writeFile(
      path.join(testDir, '.kiro/hooks/poltergeist-wards.json'),
      JSON.stringify(wardsHook, null, 2),
      'utf-8'
    )
    
    const result = runCli(testDir, ['doctor'])
    
    expect(result.stdout).toContain('wards self-test')
    expect(result.stdout).toContain('✓ PASS')
    expect(result.stdout).toContain('1 wards block correctly')
  })

  it('should fail if ward does not block', async () => {
    await setupPoltergeist(testDir)
    
    // Add a ward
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
    await fs.writeFile(
      path.join(testDir, '.poltergeist/wards.json'),
      JSON.stringify(wardsData, null, 2),
      'utf-8'
    )
    
    // Create a mock ward binary that DOES NOT block
    const wardPath = path.join(testDir, 'node_modules', '@poltergeist', 'ward', 'dist')
    await fs.mkdir(wardPath, { recursive: true })
    await fs.writeFile(
      path.join(wardPath, 'bin.js'),
      `#!/usr/bin/env node
process.exit(0);`,
      'utf-8'
    )
    
    // Update wards hook
    const wardsHook = {
      version: 'v1',
      hooks: [
        {
          name: 'broken-ward',
          trigger: 'PreToolUse',
          matcher: '^(fs_write|fs_append|str_replace|delete_file|execute_bash)$',
          action: {
            type: 'command',
            command: 'node node_modules/@poltergeist/ward/dist/bin.js broken-ward'
          }
        }
      ]
    }
    await fs.writeFile(
      path.join(testDir, '.kiro/hooks/poltergeist-wards.json'),
      JSON.stringify(wardsHook, null, 2),
      'utf-8'
    )
    
    const result = runCli(testDir, ['doctor'])
    
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('wards self-test')
    expect(result.stdout).toContain('✗ FAIL')
    expect(result.stdout).toContain('broken-ward')
  })

  it('should check workspace trust', async () => {
    await setupPoltergeist(testDir)
    
    const result = runCli(testDir, ['doctor'])
    
    expect(result.stdout).toContain('workspace trust')
    expect(result.stdout).toContain('--trust-workspace')
    expect(result.stdout).toContain('--v3')
  })

  it('should exit 0 if all checks pass', async () => {
    await setupPoltergeist(testDir)
    
    const result = runCli(testDir, ['doctor'])
    
    if (result.stdout.includes('All checks passed')) {
      expect(result.exitCode).toBe(0)
    }
  })

  it('should exit 1 if any check fails', async () => {
    await setupPoltergeist(testDir)
    
    // Remove collector to cause a failure
    await fs.rm(path.join(testDir, 'node_modules'), { recursive: true, force: true })
    
    const result = runCli(testDir, ['doctor'])
    
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('Some checks failed')
  })

  it('should provide fixes for each failure', async () => {
    // Don't set up poltergeist - everything should fail with fixes
    const result = runCli(testDir, ['doctor'])
    
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toMatch(/Fix:.*poltergeist init/i)
  })

  it('should check wards.json is not git-ignored when ward hooks exist', async () => {
    await setupPoltergeist(testDir)
    
    // Add a ward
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
    await fs.writeFile(
      path.join(testDir, '.poltergeist/wards.json'),
      JSON.stringify(wardsData, null, 2),
      'utf-8'
    )
    
    // Create a mock ward binary
    const wardPath = path.join(testDir, 'node_modules', '@poltergeist', 'ward', 'dist')
    await fs.mkdir(wardPath, { recursive: true })
    await fs.writeFile(
      path.join(wardPath, 'bin.js'),
      `#!/usr/bin/env node
process.stderr.write("Blocked by ward 'test-ward': write under src/ is not allowed. Ask the user.\\n");
process.exit(2);`,
      'utf-8'
    )
    
    // Update wards hook with fail-closed wrapper
    const wardsHook = {
      version: 'v1',
      hooks: [
        {
          name: 'poltergeist-wards',
          trigger: 'PreToolUse',
          matcher: '^(fs_write|fs_append|str_replace|delete_file|execute_bash)$',
          action: {
            type: 'command',
            command: 'node node_modules/@poltergeist/ward/dist/bin.js --all; s=$?; test $s -eq 0 -o $s -eq 2 || { echo "Poltergeist ward not installed: run npm ci && npm run build" >&2; exit 2; }; exit $s'
          }
        }
      ]
    }
    await fs.writeFile(
      path.join(testDir, '.kiro/hooks/poltergeist-wards.json'),
      JSON.stringify(wardsHook, null, 2),
      'utf-8'
    )
    
    // Initialize git repo and add .gitignore that ignores wards.json
    execSync('git init', { cwd: testDir, stdio: 'ignore' })
    execSync('git config user.email "test@example.com"', { cwd: testDir, stdio: 'ignore' })
    execSync('git config user.name "Test User"', { cwd: testDir, stdio: 'ignore' })
    
    await fs.writeFile(
      path.join(testDir, '.gitignore'),
      '.poltergeist/\n',
      'utf-8'
    )
    
    const result = runCli(testDir, ['doctor'])
    
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('wards git-tracking')
    expect(result.stdout).toContain('✗ FAIL')
    expect(result.stdout).toMatch(/git-ignored.*ward hooks exist/i)
  })

  it('should pass when wards.json is tracked by git', async () => {
    await setupPoltergeist(testDir)
    
    // Add a ward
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
    await fs.writeFile(
      path.join(testDir, '.poltergeist/wards.json'),
      JSON.stringify(wardsData, null, 2),
      'utf-8'
    )
    
    // Create a mock ward binary that handles --all flag
    const wardPath = path.join(testDir, 'node_modules', '@poltergeist', 'ward', 'dist')
    await fs.mkdir(wardPath, { recursive: true })
    await fs.writeFile(
      path.join(wardPath, 'bin.js'),
      `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.includes('--all')) {
  // Read stdin for the hook event
  const chunks = [];
  process.stdin.on('data', chunk => chunks.push(chunk));
  process.stdin.on('end', () => {
    try {
      const input = Buffer.concat(chunks).toString();
      const event = JSON.parse(input);
      // Check if this is a write to src/
      if (event.tool_input && event.tool_input.path && event.tool_input.path.startsWith('src/')) {
        process.stderr.write("Blocked by ward 'test-ward': write under src/ is not allowed. Ask the user.\\n");
        process.exit(2);
      } else {
        process.exit(0);
      }
    } catch (err) {
      process.exit(0);
    }
  });
} else {
  process.exit(2);
}`,
      'utf-8'
    )
    
    // Update wards hook with fail-closed wrapper
    const wardsHook = {
      version: 'v1',
      hooks: [
        {
          name: 'poltergeist-wards',
          trigger: 'PreToolUse',
          matcher: '^(fs_write|fs_append|str_replace|delete_file|execute_bash)$',
          action: {
            type: 'command',
            command: 'node node_modules/@poltergeist/ward/dist/bin.js --all; s=$?; test $s -eq 0 -o $s -eq 2 || { echo "Poltergeist ward not installed: run npm ci && npm run build" >&2; exit 2; }; exit $s'
          }
        }
      ]
    }
    await fs.writeFile(
      path.join(testDir, '.kiro/hooks/poltergeist-wards.json'),
      JSON.stringify(wardsHook, null, 2),
      'utf-8'
    )
    
    // Initialize git repo with proper .gitignore
    execSync('git init', { cwd: testDir, stdio: 'ignore' })
    execSync('git config user.email "test@example.com"', { cwd: testDir, stdio: 'ignore' })
    execSync('git config user.name "Test User"', { cwd: testDir, stdio: 'ignore' })
    
    await fs.writeFile(
      path.join(testDir, '.gitignore'),
      '.poltergeist/*\n!.poltergeist/wards.json\n',
      'utf-8'
    )
    
    const result = runCli(testDir, ['doctor'])
    
    expect(result.stdout).toContain('wards git-tracking')
    expect(result.stdout).toContain('✓ PASS')
    expect(result.stdout).toContain('not ignored; commit it')
  })
})
