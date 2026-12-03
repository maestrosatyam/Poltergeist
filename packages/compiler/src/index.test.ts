/**
 * Poltergeist Compiler Package Tests
 * 
 * Property-based tests for the compiler functions.
 */

import { describe, it, expect } from "vitest"
import fc from "fast-check"
import { compileWard, compileAllWards, Ward } from "./index.js"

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
          expect(hook.action.command).toBe(`node node_modules/@poltergeist/ward/dist/bin.js --all`)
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
    expect(result.hooks[0].action.command).toContain("--all")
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

  it("command format is exactly node <path> --all", () => {
    fc.assert(
      fc.property(
        fc.array(wardArb(), { minLength: 0, maxLength: 10 }),
        (wards) => {
          const hookFile = compileAllWards(wards)
          const hook = hookFile.hooks[0]
          
          // Command must match the expected pattern
          expect(hook.action.command).toMatch(/^node [A-Za-z0-9_./@-]+ --all$/)
          
          // Command must end with --all
          const parts = hook.action.command.split(' ')
          expect(parts[0]).toBe('node')
          expect(parts[parts.length - 1]).toBe('--all')
        }
      ),
      { numRuns: 300 }
    )
  })

  it("produces deterministic command format", () => {
    // For any ward set, the command should always be: "node <path> --all"
    fc.assert(
      fc.property(
        fc.array(wardArb(), { minLength: 0, maxLength: 10 }),
        (wards) => {
          const result1 = compileAllWards(wards)
          const result2 = compileAllWards(wards)
          
          expect(result1.hooks[0].action.command).toBe(result2.hooks[0].action.command)
          expect(result1.hooks[0].action.command).toBe(`node node_modules/@poltergeist/ward/dist/bin.js --all`)
        }
      ),
      { numRuns: 300 }
    )
  })

  it("command format is always --all in stable mode", () => {
    fc.assert(
      fc.property(
        fc.array(wardArb(), { minLength: 1, maxLength: 10 }),
        (wards) => {
          const result = compileAllWards(wards)
          
          // Should always have exactly one hook with --all command
          expect(result.hooks.length).toBe(1)
          expect(result.hooks[0].action.command).toBe(`node node_modules/@poltergeist/ward/dist/bin.js --all`)
          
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
    expect(result.hooks[0].action.command).toBe("node custom/ward.js --all")
  })
})

describe("selfTestWardHook", () => {
  it("is exported and has correct signature", async () => {
    const mod = await import("./index.js")
    expect(typeof mod.selfTestWardHook).toBe("function")
  })
})
