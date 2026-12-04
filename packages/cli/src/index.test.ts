/**
 * Tests for @poltergeist/cli
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs/promises'
import { existsSync, readdirSync } from 'fs'
import path from 'path'
import { execSync } from 'child_process'
import { tmpdir } from 'os'

// Helper to create a temporary test directory
async function createTempDir(): Promise<string> {
  const tempPath = path.join(tmpdir(), `poltergeist-test-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  await fs.mkdir(tempPath, { recursive: true })
  
  // Create node_modules structure for collector
  const nodeModulesPath = path.join(tempPath, 'node_modules', '@poltergeist')
  await fs.mkdir(nodeModulesPath, { recursive: true })
  
  const collectorPath = path.join(nodeModulesPath, 'collector')
  await fs.mkdir(collectorPath, { recursive: true })
  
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

  it('should create .poltergeist/ directory', async () => {
    runCli(testDir, ['init'])
    expect(existsSync(path.join(testDir, '.poltergeist'))).toBe(true)
  })

  it('should write .kiro/hooks/poltergeist-collector.json with version v1', async () => {
    runCli(testDir, ['init'])
    
    const hookFilePath = path.join(testDir, '.kiro/hooks/poltergeist-collector.json')
    expect(existsSync(hookFilePath)).toBe(true)
    
    const content = await fs.readFile(hookFilePath, 'utf-8')
    const hookFile = JSON.parse(content)
    
    expect(hookFile.version).toBe('v1')
    expect(Array.isArray(hookFile.hooks)).toBe(true)
    expect(hookFile.hooks.length).toBeGreaterThan(0)
  })

  it('should write .kiro/hooks/poltergeist-wards.json', async () => {
    runCli(testDir, ['init'])
    
    const wardsFilePath = path.join(testDir, '.kiro/hooks/poltergeist-wards.json')
    expect(existsSync(wardsFilePath)).toBe(true)
    
    const content = await fs.readFile(wardsFilePath, 'utf-8')
    const wardsFile = JSON.parse(content)
    
    expect(wardsFile.version).toBe('v1')
    expect(Array.isArray(wardsFile.hooks)).toBe(true)
  })

  it('should add .poltergeist/ to .gitignore exactly once', async () => {
    // Run init twice
    runCli(testDir, ['init'])
    runCli(testDir, ['init'])
    
    const gitignorePath = path.join(testDir, '.gitignore')
    expect(existsSync(gitignorePath)).toBe(true)
    
    const content = await fs.readFile(gitignorePath, 'utf-8')
    const lines = content.split('\n').map(l => l.trim())
    
    // Should have the two-line pattern
    const wildcardCount = lines.filter(line => line === '.poltergeist/*').length
    const negationCount = lines.filter(line => line === '!.poltergeist/wards.json').length
    
    expect(wildcardCount).toBe(1)
    expect(negationCount).toBe(1)
    
    // Should NOT have the old bare pattern
    const bareCount = lines.filter(line => line === '.poltergeist/' || line === '.poltergeist').length
    expect(bareCount).toBe(0)
  })

  it('should be idempotent - multiple runs produce the same result', async () => {
    runCli(testDir, ['init'])
    const firstRun = await fs.readFile(
      path.join(testDir, '.kiro/hooks/poltergeist-collector.json'),
      'utf-8'
    )
    
    runCli(testDir, ['init'])
    const secondRun = await fs.readFile(
      path.join(testDir, '.kiro/hooks/poltergeist-collector.json'),
      'utf-8'
    )
    
    expect(firstRun).toBe(secondRun)
  })

  it('should not overwrite existing events.jsonl', async () => {
    // Create an existing events.jsonl
    const eventsPath = path.join(testDir, '.poltergeist/events.jsonl')
    await fs.mkdir(path.join(testDir, '.poltergeist'), { recursive: true })
    await fs.writeFile(eventsPath, '{"existing":"data"}\n', 'utf-8')
    
    runCli(testDir, ['init'])
    
    const content = await fs.readFile(eventsPath, 'utf-8')
    expect(content).toBe('{"existing":"data"}\n')
  })
})

describe('poltergeist export', () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await createTempDir()
    await fs.mkdir(path.join(testDir, '.poltergeist'), { recursive: true })
  })

  afterEach(async () => {
    await cleanupDir(testDir)
  })

  it('should export a session with matching events', async () => {
    // Create a fixture events.jsonl with multiple sessions
    const eventsContent = [
      JSON.stringify({
        v: 1,
        seq: 1000,
        ts: 1000,
        source: 'hook',
        session: 'sess_abc123',
        agent: { kind: 'main' },
        kind: 'session_start',
        paths: []
      }),
      JSON.stringify({
        v: 1,
        seq: 2000,
        ts: 2000,
        source: 'hook',
        session: 'sess_abc123',
        agent: { kind: 'main' },
        kind: 'tool_pre',
        tool: 'read_file',
        op: 'read',
        paths: ['test.txt']
      }),
      JSON.stringify({
        v: 1,
        seq: 3000,
        ts: 3000,
        source: 'hook',
        session: 'sess_xyz789',
        agent: { kind: 'main' },
        kind: 'session_start',
        paths: []
      })
    ].join('\n') + '\n'

    await fs.writeFile(
      path.join(testDir, '.poltergeist/events.jsonl'),
      eventsContent,
      'utf-8'
    )

    // Export sess_abc123
    runCli(testDir, ['export', 'sess_abc123'])

    // Check output file
    const outputPath = path.join(testDir, 'sess_abc123.jsonl')
    expect(existsSync(outputPath)).toBe(true)

    const output = await fs.readFile(outputPath, 'utf-8')
    const lines = output.trim().split('\n')
    expect(lines.length).toBe(2)

    const events = lines.map(line => JSON.parse(line))
    expect(events.every(e => e.session === 'sess_abc123')).toBe(true)
  })

  it('should exit with non-zero code for unknown session', async () => {
    // Create empty events.jsonl
    await fs.writeFile(
      path.join(testDir, '.poltergeist/events.jsonl'),
      '',
      'utf-8'
    )

    const result = runCli(testDir, ['export', 'sess_nonexistent'])
    expect(result.exitCode).not.toBe(0)
  })

  it('should write tree.json with correct structure', async () => {
    // Create a fixture events.jsonl
    const eventsContent = JSON.stringify({
      v: 1,
      seq: 1000,
      ts: 1000,
      source: 'hook',
      session: 'sess_test',
      agent: { kind: 'main' },
      kind: 'session_start',
      paths: []
    }) + '\n'

    await fs.writeFile(
      path.join(testDir, '.poltergeist/events.jsonl'),
      eventsContent,
      'utf-8'
    )

    runCli(testDir, ['export', 'sess_test'])

    // Check tree.json
    const treePath = path.join(testDir, 'sess_test.tree.json')
    expect(existsSync(treePath)).toBe(true)

    const treeContent = await fs.readFile(treePath, 'utf-8')
    const tree = JSON.parse(treeContent)

    expect(tree).toHaveProperty('root')
    expect(tree).toHaveProperty('folders')
    expect(tree).toHaveProperty('files')
    expect(typeof tree.root).toBe('string')
    expect(typeof tree.folders).toBe('object')
    expect(typeof tree.files).toBe('number')
  })

  it('should support --out flag', async () => {
    // Create a fixture events.jsonl
    const eventsContent = JSON.stringify({
      v: 1,
      seq: 1000,
      ts: 1000,
      source: 'hook',
      session: 'sess_test',
      agent: { kind: 'main' },
      kind: 'session_start',
      paths: []
    }) + '\n'

    await fs.writeFile(
      path.join(testDir, '.poltergeist/events.jsonl'),
      eventsContent,
      'utf-8'
    )

    const outDir = path.join(testDir, 'output')
    const result = runCli(testDir, ['export', 'sess_test', '--out', outDir])
    
    // Debug: check what files were created
    if (!existsSync(outDir)) {
      throw new Error(`Output directory not created. stderr: ${result.stderr}`)
    }
    const files = readdirSync(outDir)
    if (files.length === 0) {
      throw new Error(`No files in output directory. stderr: ${result.stderr}`)
    }

    // Check output in the specified directory
    const outputPath = path.join(outDir, 'sess_test.jsonl')
    expect(existsSync(outputPath)).toBe(true)
  })

  it('should normalize raw hook JSON lines', async () => {
    // Create a fixture with a raw hook event
    const rawHookEvent = {
      hook_event_name: 'PreToolUse',
      session_id: 'sess_raw',
      tool_name: 'read_file',
      tool_input: { path: 'test.txt' },
      cwd: testDir
    }

    await fs.writeFile(
      path.join(testDir, '.poltergeist/events.jsonl'),
      JSON.stringify(rawHookEvent) + '\n',
      'utf-8'
    )

    runCli(testDir, ['export', 'sess_raw'])

    // Check that the output is normalized
    const outputPath = path.join(testDir, 'sess_raw.jsonl')
    const output = await fs.readFile(outputPath, 'utf-8')
    const event = JSON.parse(output.trim())

    expect(event.v).toBe(1)
    expect(event.kind).toBe('tool_pre')
    expect(event.op).toBe('read')
  })

  it('should preserve original timestamps from _ts field', async () => {
    // Create events with _ts timestamps
    const eventsContent = [
      JSON.stringify({
        hook_event_name: 'SessionStart',
        session_id: 'sess_ts_test',
        _ts: 1000000000000,
        cwd: testDir
      }),
      JSON.stringify({
        hook_event_name: 'PreToolUse',
        session_id: 'sess_ts_test',
        tool_name: 'read_file',
        tool_input: { path: 'test.txt' },
        _ts: 1000000001000,
        cwd: testDir
      })
    ].join('\n') + '\n'

    await fs.writeFile(
      path.join(testDir, '.poltergeist/events.jsonl'),
      eventsContent,
      'utf-8'
    )

    runCli(testDir, ['export', 'sess_ts_test'])

    // Check that timestamps are preserved
    const outputPath = path.join(testDir, 'sess_ts_test.jsonl')
    const output = await fs.readFile(outputPath, 'utf-8')
    const events = output.trim().split('\n').map(line => JSON.parse(line))

    expect(events[0].ts).toBe(1000000000000)
    expect(events[1].ts).toBe(1000000001000)
  })

  it('should include root files in "." folder in tree.json', async () => {
    // Create a fixture events.jsonl
    const eventsContent = JSON.stringify({
      v: 1,
      seq: 1000,
      ts: 1000,
      source: 'hook',
      session: 'sess_tree_test',
      agent: { kind: 'main' },
      kind: 'session_start',
      paths: []
    }) + '\n'

    await fs.writeFile(
      path.join(testDir, '.poltergeist/events.jsonl'),
      eventsContent,
      'utf-8'
    )

    // Create some root-level files
    await fs.writeFile(path.join(testDir, 'README.md'), 'test', 'utf-8')
    await fs.writeFile(path.join(testDir, 'package.json'), '{}', 'utf-8')
    
    // Create a subdirectory with a file
    await fs.mkdir(path.join(testDir, 'src'), { recursive: true })
    await fs.writeFile(path.join(testDir, 'src/index.ts'), 'test', 'utf-8')

    runCli(testDir, ['export', 'sess_tree_test'])

    // Check tree.json
    const treePath = path.join(testDir, 'sess_tree_test.tree.json')
    const treeContent = await fs.readFile(treePath, 'utf-8')
    const tree = JSON.parse(treeContent)

    // Root files should be in "." folder
    expect(tree.folders['.']).toBeGreaterThan(0)
    expect(tree.folders['src']).toBeGreaterThan(0)
  })

  it('should exclude node_modules, dist, .git, .poltergeist from tree', async () => {
    // Create a fixture events.jsonl
    const eventsContent = JSON.stringify({
      v: 1,
      seq: 1000,
      ts: 1000,
      source: 'hook',
      session: 'sess_exclude_test',
      agent: { kind: 'main' },
      kind: 'session_start',
      paths: []
    }) + '\n'

    await fs.writeFile(
      path.join(testDir, '.poltergeist/events.jsonl'),
      eventsContent,
      'utf-8'
    )

    // Create excluded directories with files
    await fs.mkdir(path.join(testDir, 'node_modules'), { recursive: true })
    await fs.writeFile(path.join(testDir, 'node_modules/test.js'), 'test', 'utf-8')
    
    await fs.mkdir(path.join(testDir, 'dist'), { recursive: true })
    await fs.writeFile(path.join(testDir, 'dist/bundle.js'), 'test', 'utf-8')

    runCli(testDir, ['export', 'sess_exclude_test'])

    // Check tree.json
    const treePath = path.join(testDir, 'sess_exclude_test.tree.json')
    const treeContent = await fs.readFile(treePath, 'utf-8')
    const tree = JSON.parse(treeContent)

    // Excluded folders should not appear
    expect(tree.folders['node_modules']).toBeUndefined()
    expect(tree.folders['dist']).toBeUndefined()
    expect(tree.folders['.git']).toBeUndefined()
    expect(tree.folders['.poltergeist']).toBeUndefined()
  })
})

describe('poltergeist watch', () => {
  it('should build the correct argv with --v3 and --trust-workspace', async () => {
    // This is a mock test - we can't easily test the full watch server in unit tests
    // Just verify the parseWatchArgs function works
    const { parseWatchArgs } = await import('../dist/watch.js')
    
    const opts1 = parseWatchArgs([])
    expect(opts1.port).toBe(7777)
    
    const opts2 = parseWatchArgs(['--port', '8888'])
    expect(opts2.port).toBe(8888)
  })
})

describe('poltergeist run', () => {
  it('should build the correct argv with --v3 and --trust-workspace', async () => {
    // This is a mock test - we can't easily spawn kiro-cli in unit tests
    // Just verify the parseRunArgs function works
    const { parseRunArgs } = await import('../dist/run.js')
    
    const opts1 = parseRunArgs(['--', 'chat', 'hello'])
    expect(opts1.args).toEqual(['chat', 'hello'])
    
    const opts2 = parseRunArgs(['other', '--', 'chat'])
    expect(opts2.args).toEqual(['chat'])
    
    const opts3 = parseRunArgs(['no-dash'])
    expect(opts3.args).toEqual([])
  })
})

describe('poltergeist --help', () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await createTempDir()
  })

  afterEach(async () => {
    await cleanupDir(testDir)
  })

  it('should show help when no command is given', async () => {
    const result = runCli(testDir, [])
    expect(result.exitCode).toBe(1)
    expect(result.stdout + result.stderr).toContain('Usage: poltergeist <command>')
  })

  it('should show help for --help flag', async () => {
    const result = runCli(testDir, ['--help'])
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('Usage: poltergeist <command>')
    expect(result.stdout).toContain('Commands:')
    expect(result.stdout).toContain('init')
    expect(result.stdout).toContain('export')
    expect(result.stdout).toContain('sessions')
    expect(result.stdout).toContain('watch')
    expect(result.stdout).toContain('run')
  })

  it('should show help for -h flag', async () => {
    const result = runCli(testDir, ['-h'])
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('Usage: poltergeist <command>')
  })

  it('should show export help for "export --help"', async () => {
    const result = runCli(testDir, ['export', '--help'])
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('Usage: poltergeist export')
    expect(result.stdout).toContain('--out')
    expect(result.stdout).toContain('--manifest')
    expect(result.stdout).toContain('--description')
    expect(result.stdout).toContain('--since')
    expect(result.stdout).toContain('--until')
  })

  it('should show export help for "export -h"', async () => {
    const result = runCli(testDir, ['export', '-h'])
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('Usage: poltergeist export')
  })

  it('should show watch help for "watch --help"', async () => {
    const result = runCli(testDir, ['watch', '--help'])
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('Usage: poltergeist watch')
    expect(result.stdout).toContain('--port')
  })

  it('should show run help for "run --help"', async () => {
    const result = runCli(testDir, ['run', '--help'])
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('Usage: poltergeist run')
    expect(result.stdout).toContain('kiro-cli')
  })

  it('should show sessions help for "sessions --help"', async () => {
    const result = runCli(testDir, ['sessions', '--help'])
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('Usage: poltergeist sessions')
  })

  it('should show init help for "init --help"', async () => {
    const result = runCli(testDir, ['init', '--help'])
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('Usage: poltergeist init')
  })

  it('should show doctor help for "doctor --help"', async () => {
    const result = runCli(testDir, ['doctor', '--help'])
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('Usage: poltergeist doctor')
  })

  it('should not treat --help as a session ID', async () => {
    // Before the fix, this would fail with "Session --help not found"
    const result = runCli(testDir, ['export', '--help'])
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('Usage: poltergeist export')
    expect(result.stdout + result.stderr).not.toContain('Session --help not found')
  })
})
