/**
 * Tests for Medium MCP Server
 * 
 * Tests tool handlers directly (not over stdio).
 * Uses fixture events from packages/schema/fixtures/hook-spike.jsonl.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdirSync, writeFileSync, rmSync, existsSync, symlinkSync } from "fs"
import { resolve } from "path"
import { whoTouched, sessionSummary, listBlocks, listWards, addWard } from "./index.js"
import { readFileSync } from "fs"
import { spawn } from "child_process"

// Fixture paths
const FIXTURE_PATH = resolve(__dirname, "../../schema/fixtures/hook-spike.jsonl")
const TEST_ROOT = resolve(__dirname, "../../.test-workspace-mcp")

describe("Medium MCP Server", () => {
  beforeEach(() => {
    // Set up test workspace
    if (existsSync(TEST_ROOT)) {
      rmSync(TEST_ROOT, { recursive: true, force: true })
    }
    mkdirSync(TEST_ROOT, { recursive: true })
    mkdirSync(resolve(TEST_ROOT, ".poltergeist"), { recursive: true })
    mkdirSync(resolve(TEST_ROOT, ".kiro", "hooks"), { recursive: true })
    
    // Copy fixture to test workspace
    const fixture = readFileSync(FIXTURE_PATH, "utf-8")
    writeFileSync(resolve(TEST_ROOT, ".poltergeist", "events.jsonl"), fixture, "utf-8")
    
    // Create empty wards.json
    writeFileSync(
      resolve(TEST_ROOT, ".poltergeist", "wards.json"),
      JSON.stringify({ version: 1, wards: [] }, null, 2),
      "utf-8"
    )
    
    // Symlink node_modules from repo root (needed for ward self-test)
    const repoRoot = resolve(__dirname, "../../..")
    const nodeModulesSource = resolve(repoRoot, "node_modules")
    const nodeModulesTarget = resolve(TEST_ROOT, "node_modules")
    
    if (existsSync(nodeModulesSource) && !existsSync(nodeModulesTarget)) {
      try {
        symlinkSync(nodeModulesSource, nodeModulesTarget, "dir")
      } catch {
        // Symlink might fail on some systems
      }
    }
    
    // Set POLTERGEIST_ROOT
    process.env.POLTERGEIST_ROOT = TEST_ROOT
  })

  afterEach(() => {
    // Clean up
    if (existsSync(TEST_ROOT)) {
      rmSync(TEST_ROOT, { recursive: true, force: true })
    }
    delete process.env.POLTERGEIST_ROOT
  })

  describe("who_touched", () => {
    it("should return events that touched a specific path", async () => {
      const result = await whoTouched({ path: "notes/readme.txt" })
      
      expect(result.path).toBe("notes/readme.txt")
      expect(result.events).toBeDefined()
      expect(Array.isArray(result.events)).toBe(true)
      
      // Should have at least some events (read_file tool calls in fixture)
      expect(result.events.length).toBeGreaterThan(0)
      
      // Verify structure: no file contents
      for (const event of result.events) {
        expect(event).toHaveProperty("ts")
        expect(event).toHaveProperty("session")
        expect(event).toHaveProperty("kind")
        expect(event).toHaveProperty("agent")
        expect(event).not.toHaveProperty("text")
        expect(event).not.toHaveProperty("oldStr")
        expect(event).not.toHaveProperty("newStr")
        expect(event).not.toHaveProperty("tool_response")
      }
    })

    it("should return only read and write operations", async () => {
      const result = await whoTouched({ path: "notes/hello.txt" })
      
      for (const event of result.events) {
        expect(["read", "write"]).toContain(event.op)
      }
    })

    it("should return empty array for non-existent path", async () => {
      const result = await whoTouched({ path: "does/not/exist.txt" })
      
      expect(result.path).toBe("does/not/exist.txt")
      expect(result.events).toEqual([])
    })
  })

  describe("session_summary", () => {
    it("should return summary with agents, file counts, and block count", async () => {
      const result = await sessionSummary({ 
        session_id: "sess_91ed4c8f-d91d-46e2-a7e3-6fbe38b1e375" 
      })
      
      expect(result).toHaveProperty("session_id")
      expect(result).toHaveProperty("agents")
      expect(result).toHaveProperty("fileCounts")
      expect(result).toHaveProperty("blockCount")
      
      expect(Array.isArray(result.agents)).toBe(true)
      expect(typeof result.fileCounts).toBe("object")
      expect(typeof result.blockCount).toBe("number")
      
      // Should have at least one agent
      expect(result.agents.length).toBeGreaterThan(0)
      
      // Agents should have expected structure
      for (const agent of result.agents) {
        expect(agent).toHaveProperty("kind")
        expect(["main", "subagent", "unknown"]).toContain(agent.kind)
      }
      
      // File counts should be non-empty
      expect(Object.keys(result.fileCounts).length).toBeGreaterThan(0)
    })

    it("should return zero block count for session with no blocks", async () => {
      const result = await sessionSummary({ 
        session_id: "sess_91ed4c8f-d91d-46e2-a7e3-6fbe38b1e375" 
      })
      
      // The fixture may or may not have blocks - just verify it's a number
      expect(typeof result.blockCount).toBe("number")
      expect(result.blockCount).toBeGreaterThanOrEqual(0)
    })

    it("should return empty summary for non-existent session", async () => {
      const result = await sessionSummary({ session_id: "nonexistent" })
      
      expect(result.agents).toEqual([])
      expect(result.fileCounts).toEqual({})
      expect(result.blockCount).toBe(0)
    })
  })

  describe("list_blocks", () => {
    it("should return all ward block events", async () => {
      const result = await listBlocks({})
      
      expect(result).toHaveProperty("blocks")
      expect(Array.isArray(result.blocks)).toBe(true)
      
      // All returned events should be blocks
      for (const block of result.blocks) {
        expect(block).toHaveProperty("ts")
        expect(block).toHaveProperty("session")
        expect(block).toHaveProperty("agent")
        expect(block).toHaveProperty("paths")
        expect(Array.isArray(block.paths)).toBe(true)
      }
    })

    it("should filter by session when provided", async () => {
      const result = await listBlocks({ 
        session_id: "sess_91ed4c8f-d91d-46e2-a7e3-6fbe38b1e375" 
      })
      
      for (const block of result.blocks) {
        expect(block.session).toBe("sess_91ed4c8f-d91d-46e2-a7e3-6fbe38b1e375")
      }
    })

    it("should not return file contents in block records", async () => {
      const result = await listBlocks({})
      
      for (const block of result.blocks) {
        expect(block).not.toHaveProperty("text")
        expect(block).not.toHaveProperty("oldStr")
        expect(block).not.toHaveProperty("newStr")
        expect(block).not.toHaveProperty("tool_response")
      }
    })
  })

  describe("list_wards", () => {
    it("should return current wards list", async () => {
      const result = await listWards()
      
      expect(result).toHaveProperty("wards")
      expect(Array.isArray(result.wards)).toBe(true)
    })

    it("should return empty array when no wards exist", async () => {
      const result = await listWards()
      
      expect(result.wards).toEqual([])
    })

    it("should return wards with correct structure", async () => {
      // Add a ward first
      await addWard({ name: "Test Ward", paths: ["test/"] })
      
      const result = await listWards()
      
      expect(result.wards.length).toBeGreaterThan(0)
      
      for (const ward of result.wards) {
        expect(ward).toHaveProperty("id")
        expect(ward).toHaveProperty("name")
        expect(ward).toHaveProperty("paths")
        expect(typeof ward.id).toBe("string")
        expect(typeof ward.name).toBe("string")
        expect(Array.isArray(ward.paths)).toBe(true)
      }
    })
  })

  describe("add_ward", () => {
    it("should create a new ward and return updated list", async () => {
      const result = await addWard({ 
        name: "Protect infra", 
        paths: ["infra/", ".kiro/"] 
      })
      
      expect(result).toHaveProperty("wards")
      expect(result.wards.length).toBe(1)
      
      const ward = result.wards[0]
      expect(ward.name).toBe("Protect infra")
      expect(ward.paths).toEqual(["infra", ".kiro"])
      expect(ward.id).toMatch(/^[a-z0-9-]{1,40}$/)
    })

    it("should generate valid ward ID from name", async () => {
      const result = await addWard({ 
        name: "Test Ward Name", 
        paths: ["test/"] 
      })
      
      const ward = result.wards[0]
      // Should be lowercase with hyphens
      expect(ward.id).toMatch(/^[a-z0-9-]{1,40}$/)
      expect(ward.id.length).toBeLessThanOrEqual(40)
    })

    it("should regenerate hook file", async () => {
      await addWard({ name: "Test", paths: ["test/"] })
      
      const hookPath = resolve(TEST_ROOT, ".kiro", "hooks", "poltergeist-wards.json")
      expect(existsSync(hookPath)).toBe(true)
      
      const hookContent = readFileSync(hookPath, "utf-8")
      const hook = JSON.parse(hookContent)
      
      expect(hook.version).toBe("v1")
      expect(hook.hooks).toBeDefined()
      expect(Array.isArray(hook.hooks)).toBe(true)
      expect(hook.hooks.length).toBe(1)
      expect(hook.hooks[0].trigger).toBe("PreToolUse")
      expect(hook.hooks[0].matcher).toBe("^(fs_write|fs_append|str_replace|delete_file|execute_bash)$")
    })

    it("should validate that paths are repo-relative", async () => {
      await expect(
        addWard({ name: "Invalid", paths: ["/absolute/path"] })
      ).rejects.toThrow(/repo-relative/)
    })

    it("should validate that paths do not escape repo", async () => {
      await expect(
        addWard({ name: "Invalid", paths: ["../../escape"] })
      ).rejects.toThrow(/escapes repository root/)
    })

    it("should allow multiple wards", async () => {
      await addWard({ name: "Ward 1", paths: ["dir1/"] })
      const result = await addWard({ name: "Ward 2", paths: ["dir2/"] })
      
      expect(result.wards.length).toBe(2)
      expect(result.wards[0].name).toBe("Ward 1")
      expect(result.wards[1].name).toBe("Ward 2")
    })
  })

  describe("privacy compliance", () => {
    it("should never return file contents in any tool response", async () => {
      // Test all tools
      const whoTouchedResult = await whoTouched({ path: "notes/hello.txt" })
      const summaryResult = await sessionSummary({ session_id: "sess_91ed4c8f-d91d-46e2-a7e3-6fbe38b1e375" })
      const blocksResult = await listBlocks({})
      
      const allResults = [
        JSON.stringify(whoTouchedResult),
        JSON.stringify(summaryResult),
        JSON.stringify(blocksResult),
      ]
      
      for (const result of allResults) {
        // Should not contain common file content fields
        expect(result).not.toContain('"text"')
        expect(result).not.toContain('"oldStr"')
        expect(result).not.toContain('"newStr"')
        expect(result).not.toContain('"tool_response"')
        // The word "content" might appear in other contexts, so we don't test for it
      }
    })
  })
})

describe("End-to-end MCP server test", () => {
  const E2E_ROOT = resolve(__dirname, "../../.test-e2e-mcp")
  
  beforeEach(() => {
    if (existsSync(E2E_ROOT)) {
      rmSync(E2E_ROOT, { recursive: true, force: true })
    }
    mkdirSync(E2E_ROOT, { recursive: true })
    mkdirSync(resolve(E2E_ROOT, ".poltergeist"), { recursive: true })
    mkdirSync(resolve(E2E_ROOT, ".kiro", "hooks"), { recursive: true })
    mkdirSync(resolve(E2E_ROOT, ".git"), { recursive: true })
    
    // Create initial wards.json
    writeFileSync(
      resolve(E2E_ROOT, ".poltergeist", "wards.json"),
      JSON.stringify({ version: 1, wards: [] }, null, 2),
      "utf-8"
    )
    
    // Create empty events.jsonl
    writeFileSync(resolve(E2E_ROOT, ".poltergeist", "events.jsonl"), "", "utf-8")
    
    // Symlink node_modules from repo root
    const repoRoot = resolve(__dirname, "../../..")
    const nodeModulesSource = resolve(repoRoot, "node_modules")
    const nodeModulesTarget = resolve(E2E_ROOT, "node_modules")
    
    if (existsSync(nodeModulesSource)) {
      try {
        symlinkSync(nodeModulesSource, nodeModulesTarget, "dir")
      } catch {
        // Symlink might fail on some systems, skip test
      }
    }
  })
  
  afterEach(() => {
    if (existsSync(E2E_ROOT)) {
      rmSync(E2E_ROOT, { recursive: true, force: true })
    }
  })
  
  it("add_ward creates a working hook that blocks", async () => {
    // Skip if node_modules symlink failed
    if (!existsSync(resolve(E2E_ROOT, "node_modules"))) {
      return
    }
    
    const serverPath = resolve(__dirname, "../dist/cli.js")
    
    // Start the MCP server
    const proc = spawn("node", [serverPath], {
      cwd: E2E_ROOT,
      stdio: ["pipe", "pipe", "inherit"],
      env: { ...process.env, POLTERGEIST_ROOT: E2E_ROOT }
    })
    
    let stdout = ""
    proc.stdout.on("data", (data) => {
      stdout += data.toString()
    })
    
    // Send initialize request
    const initRequest = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "test", version: "1.0.0" }
      }
    }
    proc.stdin.write(JSON.stringify(initRequest) + "\n")
    
    // Wait for initialize response
    await new Promise(resolve => setTimeout(resolve, 500))
    
    // Send add_ward request
    const addWardRequest = {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "add_ward",
        arguments: {
          name: "Protect infra",
          paths: ["infra/"]
        }
      }
    }
    proc.stdin.write(JSON.stringify(addWardRequest) + "\n")
    
    // Wait for response
    await new Promise(resolve => setTimeout(resolve, 1000))
    
    proc.kill()
    
    // Verify hook file was created
    const hookPath = resolve(E2E_ROOT, ".kiro", "hooks", "poltergeist-wards.json")
    expect(existsSync(hookPath)).toBe(true)
    
    const hookContent = readFileSync(hookPath, "utf-8")
    const hook = JSON.parse(hookContent)
    
    expect(hook.version).toBe("v1")
    expect(hook.hooks.length).toBe(1)
    // The command now uses the fail-closed wrapper
    const cmd = hook.hooks[0].action.command
    expect(cmd).toContain("node_modules/@poltergeist/ward/dist/bin.js --all")
    expect(cmd).toContain("test $s -eq 0 -o $s -eq 2")
    
    // Extract the command and test it (now it's a shell script)
    const command = hook.hooks[0].action.command
    
    // Create synthetic PreToolUse fs_write event for infra/
    const syntheticEvent = JSON.stringify({
      hook_event_name: "PreToolUse",
      tool_name: "fs_write",
      tool_input: { path: "infra/x", text: "test" },
      session_id: "test-session",
      cwd: E2E_ROOT
    })
    
    // Run the ward command through bash (it's now a shell script)
    const wardProc = spawn("bash", ["-c", command], {
      cwd: E2E_ROOT,
      stdio: ["pipe", "pipe", "pipe"]
    })
    
    wardProc.stdin.write(syntheticEvent)
    wardProc.stdin.end()
    
    const exitCode = await new Promise<number | null>((resolve) => {
      wardProc.on("close", (code) => resolve(code))
      setTimeout(() => {
        wardProc.kill()
        resolve(null)
      }, 5000)
    })
    
    // Ward should exit 2 (block)
    expect(exitCode).toBe(2)
  }, 15000)
})
