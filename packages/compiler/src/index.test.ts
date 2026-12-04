/**
 * Poltergeist Compiler Package Tests
 * 
 * Property-based tests for the compiler functions.
 */

import { describe, it, expect } from "vitest"
import fc from "fast-check"
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from "fs"
import { tmpdir } from "os"
import { join, resolve } from "path"
import { fileURLToPath } from "url"
import { compileWard, compileAllWards, Ward } from "./index.js"

// The wrapper tests run the generated hook command the way Kiro does: from a workspace root whose
// node_modules contains the ward package, with the test's own .poltergeist/wards.json.
const REPO_ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..")
const WARD_BIN = join(REPO_ROOT, "node_modules/@poltergeist/ward/dist/bin.js")
function scratchWorkspace(wards: Ward[]): string {
  const dir = mkdtempSync(join(tmpdir(), "compiler-wrapper-"))
  mkdirSync(join(dir, ".poltergeist"))
  writeFileSync(join(dir, ".poltergeist/wards.json"), JSON.stringify({ version: 1, wards }))
  mkdirSync(join(dir, ".git"))
  symlinkSync(join(REPO_ROOT, "node_modules"), join(dir, "node_modules"))
  return dir
}

/**
 * Deterministic ward ID generator using fast-check
 */
function wardIdArb() {
  return fc.oneof(
    // Single character
    fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')),
    // Multi-character (can't start or end with hyphen)
    fc.tuple(
      fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')),
      fc.array(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-'.split('')), { minLength: 0, maxLength: 38 }),
      fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split(''))
    ).map(([first, middle, last]) => first + middle.join('') + last)
  )
}

/**
 * Ward generator using fast-check
 */
function wardArb(): fc.Arbitrary<Ward> {
  return fc.record({
    id: wardIdArb(),
    name: fc.string({ minLength: 1, maxLength: 50 }),
    paths: fc.array(fc.constantFrom('infra/', 'config/', 'scripts/', '.kiro/'), { minLength: 1, maxLength: 3 })
  })
}

describe("compileWard", () => {
  it("produces a valid HookFile with version v1", () => {
    fc.assert(
      fc.property(
        wardArb(),
        (ward) => {
          const result = compileWard(ward)
          
          expect(result).toBeDefined()
          expect(result.version).toBe("v1")
          expect(Array.isArray(result.hooks)).toBe(true)
          expect(result.hooks.length).toBe(1)
        }
      ),
      { numRuns: 300 }
    )
  })

  it("produces a hook with correct trigger and matcher", () => {
    fc.assert(
      fc.property(
        wardArb(),
        (ward) => {
          const result = compileWard(ward)
          const hook = result.hooks[0]
          
          expect(hook).toBeDefined()
          expect(hook.trigger).toBe("PreToolUse")
          expect(hook.matcher).toBe("^(fs_write|fs_append|str_replace|delete_file|execute_bash)$")
        }
      ),
      { numRuns: 300 }
    )
  })

  it("produces a hook with correct command format", () => {
    fc.assert(
      fc.property(
        wardArb(),
        (ward) => {
          const result = compileWard(ward)
          const hook = result.hooks[0]
          
          expect(hook.name).toBe(ward.id)
          expect(hook.action.type).toBe("command")
          expect(hook.action.command).toBe(`node node_modules/@poltergeist/ward/dist/bin.js ${ward.id}`)
        }
      ),
      { numRuns: 300 }
    )
  })

  it("validates ward id format and throws on invalid id", () => {
    const invalidIds = [
      "", // empty
      "A", // uppercase
      " Ward-A", // space
      "ward_a", // underscore
      "ward.a", // dot
      "ward-a".padEnd(41, "-"), // too long (41 chars)
      "-ward", // starts with hyphen
      "ward-", // ends with hyphen
    ]
    
    for (const invalidId of invalidIds) {
      expect(() => compileWard({ id: invalidId, name: "Test", paths: [] }))
        .toThrowError()
    }
  })

  it("works with minimal valid ward id", () => {
    const ward = { id: "a", name: "Test", paths: [] }
    const result = compileWard(ward)
    
    expect(result.version).toBe("v1")
    expect(result.hooks[0].name).toBe("a")
    expect(result.hooks[0].action.command).toBe("node node_modules/@poltergeist/ward/dist/bin.js a")
  })

  it("works with maximum length ward id", () => {
    const ward = { id: "a" + "b".repeat(38) + "c", name: "Test", paths: [] }
    const result = compileWard(ward)
    
    expect(result.version).toBe("v1")
    expect(result.hooks[0].name).toBe(ward.id)
    expect(result.hooks[0].action.command).toBe(`node node_modules/@poltergeist/ward/dist/bin.js ${ward.id}`)
  })

  it("handles multiple calls independently", () => {
    fc.assert(
      fc.property(
        wardArb(),
        wardArb(),
        (ward1, ward2) => {
          const result1 = compileWard(ward1)
          const result2 = compileWard(ward2)
          
          expect(result1.hooks[0].name).toBe(ward1.id)
          expect(result2.hooks[0].name).toBe(ward2.id)
        }
      ),
      { numRuns: 300 }
    )
  })
})

describe("compileAllWards", () => {
  it("produces a valid HookFile with version v1 and single --all hook", () => {
    fc.assert(
      fc.property(
        fc.array(wardArb(), { minLength: 1, maxLength: 10 }),
        (wards) => {
          const result = compileAllWards(wards)
          
          expect(result).toBeDefined()
          expect(result.version).toBe("v1")
          expect(Array.isArray(result.hooks)).toBe(true)
          expect(result.hooks.length).toBe(1) // Single --all hook
          expect(result.hooks[0].name).toBe("poltergeist-ward-all")
          expect(result.hooks[0].action.command).toContain("--all")
        }
      ),
      { numRuns: 300 }
    )
  })

  it("produces one --all hook regardless of ward count", () => {
    fc.assert(
      fc.property(
        fc.array(wardArb(), { minLength: 1, maxLength: 10 }),
        (wards) => {
          const result = compileAllWards(wards)
          
          expect(result.hooks.length).toBe(1)
          
          const hook = result.hooks[0]
          expect(hook.name).toBe("poltergeist-ward-all")
          expect(hook.trigger).toBe("PreToolUse")
          expect(hook.matcher).toBe("^(fs_write|fs_append|str_replace|delete_file|execute_bash)$")
          expect(hook.action.type).toBe("command")
          
          // Extract the base command (before the semicolon)
          const baseCommand = hook.action.command.split(';')[0].trim()
          expect(baseCommand).toBe(`node node_modules/@poltergeist/ward/dist/bin.js --all`)
          expect(hook.timeout).toBe(10000)
        }
      ),
      { numRuns: 300 }
    )
  })

  it("handles empty wards array with stable --all hook", () => {
    const result = compileAllWards([])
    
    expect(result.version).toBe("v1")
    expect(result.hooks.length).toBe(1) // Stable hook even with no wards
    expect(result.hooks[0].name).toBe("poltergeist-ward-all")
    
    // Extract base command before the semicolon
    const baseCommand = result.hooks[0].action.command.split(';')[0].trim()
    expect(baseCommand).toContain("--all")
  })

  it("does not validate ward ids in --all mode", () => {
    // In --all mode, ward IDs are not encoded in the hook command,
    // so we don't validate them during compilation
    const validWard = { id: "valid", name: "Valid", paths: ['infra/'] }
    const invalidWard = { id: "INVALID", name: "Bad", paths: [] }
    
    expect(() => compileAllWards([validWard, invalidWard])).not.toThrow()
  })

  it("works with single ward", () => {
    fc.assert(
      fc.property(
        wardArb(),
        (ward) => {
          const result = compileAllWards([ward])
          
          expect(result.hooks.length).toBe(1)
          expect(result.hooks[0].name).toBe("poltergeist-ward-all")
          expect(result.hooks[0].action.command).toContain("--all")
        }
      ),
      { numRuns: 300 }
    )
  })
})

describe("Property 6: Ward compiler round-trip equivalence", () => {
  it("should produce stable --all hook for any ward set", () => {
    // Property: compileAllWards always produces one --all hook
    // regardless of ward count
    fc.assert(
      fc.property(
        fc.array(wardArb(), { minLength: 1, maxLength: 10 }),
        (wards) => {
          const hookFile = compileAllWards(wards)
          
          // Should always have exactly one hook
          expect(hookFile.hooks.length).toBe(1)
          
          // Hook name should be stable
          expect(hookFile.hooks[0].name).toBe("poltergeist-ward-all")
          
          // Command should end with --all
          expect(hookFile.hooks[0].action.command).toContain("--all")
        }
      ),
      { numRuns: 300 }
    )
  })

  it("command format is exactly node <path> --all with fail-closed wrapper", () => {
    fc.assert(
      fc.property(
        fc.array(wardArb(), { minLength: 0, maxLength: 10 }),
        (wards) => {
          const hookFile = compileAllWards(wards)
          const hook = hookFile.hooks[0]
          
          // Command must include the base format and fail-closed wrapper
          expect(hook.action.command).toContain('node')
          expect(hook.action.command).toContain('--all')
          expect(hook.action.command).toContain('exit 2')
          
          // Extract base command before the semicolon (new format: node ... --all; s=$?; ...)
          const baseCommand = hook.action.command.split(';')[0].trim()
          expect(baseCommand).toMatch(/^node [A-Za-z0-9_./@-]+ --all$/)
        }
      ),
      { numRuns: 300 }
    )
  })

  it("produces deterministic command format with fail-closed wrapper", () => {
    // For any ward set, the command should always be: "node <path> --all; s=$?; test $s -eq 0 -o $s -eq 2 || { ... exit 2; }; exit $s"
    fc.assert(
      fc.property(
        fc.array(wardArb(), { minLength: 0, maxLength: 10 }),
        (wards) => {
          const result1 = compileAllWards(wards)
          const result2 = compileAllWards(wards)
          
          expect(result1.hooks[0].action.command).toBe(result2.hooks[0].action.command)
          
          // Extract base command to check determinism
          const base1 = result1.hooks[0].action.command.split(';')[0].trim()
          const base2 = result2.hooks[0].action.command.split(';')[0].trim()
          expect(base1).toBe(`node node_modules/@poltergeist/ward/dist/bin.js --all`)
          expect(base2).toBe(`node node_modules/@poltergeist/ward/dist/bin.js --all`)
        }
      ),
      { numRuns: 300 }
    )
  })

  it("command format is always --all in stable mode with fail-closed wrapper", () => {
    fc.assert(
      fc.property(
        fc.array(wardArb(), { minLength: 1, maxLength: 10 }),
        (wards) => {
          const result = compileAllWards(wards)
          
          // Should always have exactly one hook with --all command
          expect(result.hooks.length).toBe(1)
          
          // Extract base command before the semicolon
          const baseCommand = result.hooks[0].action.command.split(';')[0].trim()
          expect(baseCommand).toBe(`node node_modules/@poltergeist/ward/dist/bin.js --all`)
          
          // The --all command means ward names never appear in the command
          // (as opposed to per-ward mode where the hook command included the ward ID)
        }
      ),
      { numRuns: 300 }
    )
  })
})

describe("CompileOptions", () => {
  it("accepts custom wardEntry path", () => {
    const ward = { id: "test", name: "Test", paths: ["infra/"] }
    const result = compileWard(ward, { wardEntry: "custom/path/to/ward.js" })
    
    expect(result.hooks[0].action.command).toBe("node custom/path/to/ward.js test")
  })

  it("validates wardEntry path format", () => {
    const ward = { id: "test", name: "Test", paths: ["infra/"] }
    
    expect(() => compileWard(ward, { wardEntry: "/absolute/path" }))
      .toThrow(/repo-relative/)
    
    expect(() => compileWard(ward, { wardEntry: "../escape/path" }))
      .toThrow(/\.\. segments/)
  })

  it("applies options to all wards in compileAllWards", () => {
    const wards = [
      { id: "ward1", name: "Ward 1", paths: ["infra/"] },
      { id: "ward2", name: "Ward 2", paths: ["config/"] }
    ]
    const result = compileAllWards(wards, { wardEntry: "custom/ward.js" })
    
    // With --all mode, there's only one hook command
    expect(result.hooks.length).toBe(1)
    
    // Extract base command before the semicolon
    const baseCommand = result.hooks[0].action.command.split(';')[0].trim()
    expect(baseCommand).toBe("node custom/ward.js --all")
  })
})

describe("selfTestWardHook", () => {
  it("is exported and has correct signature", async () => {
    const mod = await import("./index.js")
    expect(typeof mod.selfTestWardHook).toBe("function")
  })
})

describe("Ward hook command behavior", () => {
  it.skipIf(!existsSync(WARD_BIN))("exits 2 with block message when ward blocks (no hint)", async () => {
    const { spawn } = await import("child_process")
    const { compileAllWards } = await import("./index.js")
    
    const wards = [{ id: "test-ward", name: "Test Ward", paths: ["deploy/"] }]
    const hookFile = compileAllWards(wards)
    const command = hookFile.hooks[0].action.command
    const ws = scratchWorkspace(wards)
    
    // Simulate a block by providing a synthetic event that will trigger a ward
    const syntheticEvent = JSON.stringify({
      hook_event_name: "PreToolUse",
      tool_name: "fs_write",
      tool_input: { path: "deploy/test.txt", text: "test" },
      session_id: "test-session",
      cwd: ws
    })
    
    const result = await new Promise<{ code: number | null; stderr: string }>((resolve) => {
      let stderr = ""
      const proc = spawn("bash", ["-c", command], {
        cwd: ws,
        stdio: ["pipe", "pipe", "pipe"]
      })
      
      proc.stderr.on("data", (chunk) => {
        stderr += chunk.toString()
      })
      
      proc.stdin.write(syntheticEvent)
      proc.stdin.end()
      
      proc.on("close", (code) => {
        resolve({ code, stderr })
      })
      
      proc.on("error", () => {
        resolve({ code: null, stderr })
      })
      
      setTimeout(() => {
        proc.kill()
        resolve({ code: null, stderr })
      }, 5000)
    })
    
    expect(result.code).toBe(2)
    expect(result.stderr).toContain("Blocked by ward")
    expect(result.stderr).not.toContain("Poltergeist ward not installed")
  })

  it.skipIf(!existsSync(WARD_BIN))("exits 0 with no stderr when ward allows", async () => {
    const { spawn } = await import("child_process")
    const { compileAllWards } = await import("./index.js")
    
    const wards = [{ id: "test-ward", name: "Test Ward", paths: ["deploy/"] }]
    const hookFile = compileAllWards(wards)
    const command = hookFile.hooks[0].action.command
    const ws = scratchWorkspace(wards)
    
    // Simulate an allow by providing an event outside the warded path
    const syntheticEvent = JSON.stringify({
      hook_event_name: "PreToolUse",
      tool_name: "fs_write",
      tool_input: { path: "src/test.txt", text: "test" },
      session_id: "test-session",
      cwd: ws
    })
    
    const result = await new Promise<{ code: number | null; stderr: string }>((resolve) => {
      let stderr = ""
      const proc = spawn("bash", ["-c", command], {
        cwd: ws,
        stdio: ["pipe", "pipe", "pipe"]
      })
      
      proc.stderr.on("data", (chunk) => {
        stderr += chunk.toString()
      })
      
      proc.stdin.write(syntheticEvent)
      proc.stdin.end()
      
      proc.on("close", (code) => {
        resolve({ code, stderr })
      })
      
      proc.on("error", () => {
        resolve({ code: null, stderr })
      })
      
      setTimeout(() => {
        proc.kill()
        resolve({ code: null, stderr })
      }, 5000)
    })
    
    expect(result.code).toBe(0)
    expect(result.stderr).toBe("")
  })

  it("exits 2 with hint when ward binary is missing", async () => {
    const { spawn } = await import("child_process")
    const { compileAllWards } = await import("./index.js")
    
    const wards = [{ id: "test-ward", name: "Test Ward", paths: ["deploy/"] }]
    // Use a non-existent ward path
    const hookFile = compileAllWards(wards, { wardEntry: "nonexistent/ward/bin.js" })
    const command = hookFile.hooks[0].action.command
    
    const syntheticEvent = JSON.stringify({
      hook_event_name: "PreToolUse",
      tool_name: "fs_write",
      tool_input: { path: "deploy/test.txt", text: "test" },
      session_id: "test-session",
      cwd: process.cwd()
    })
    
    const result = await new Promise<{ code: number | null; stderr: string }>((resolve) => {
      let stderr = ""
      const proc = spawn("bash", ["-c", command], {
        cwd: process.cwd(),
        stdio: ["pipe", "pipe", "pipe"]
      })
      
      proc.stderr.on("data", (chunk) => {
        stderr += chunk.toString()
      })
      
      proc.stdin.write(syntheticEvent)
      proc.stdin.end()
      
      proc.on("close", (code) => {
        resolve({ code, stderr })
      })
      
      proc.on("error", () => {
        resolve({ code: null, stderr })
      })
      
      setTimeout(() => {
        proc.kill()
        resolve({ code: null, stderr })
      }, 5000)
    })
    
    expect(result.code).toBe(2)
    expect(result.stderr).toContain("Poltergeist ward not installed")
  })
})
