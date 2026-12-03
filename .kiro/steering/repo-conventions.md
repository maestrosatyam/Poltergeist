---
inclusion: always
---

# Repo conventions (written by the human/reviewer side)

- Package manager is npm 9 with npm workspaces. Reference sibling packages with the version range `"*"` (e.g. `"@poltergeist/schema": "*"`). Never use the `workspace:` protocol; npm 9 rejects it and breaks installs for every package.
- Do not run `npm install` unless your prompt says so; several Kiro sessions work in parallel and share one lockfile. If a dependency is missing, stop and name it.
- Each package: ESM, TypeScript strict, `src/` sources, `dist/` build output via `tsc`, tests with vitest and fast-check next to the code (`*.test.ts`).
- Hooks run with the workspace root as the working directory. Use repo-relative paths in hook commands.
- Hook files use `"version": "v1"`. Headless runs need `--v3 --trust-workspace` for workspace hooks to fire.
