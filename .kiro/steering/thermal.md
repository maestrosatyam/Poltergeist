---
inclusion: always
---

# Thermal safety (this laptop powers off near 95 C)

- Run every CPU-heavy command through the thermal wrapper: `bash tools/heavy.sh <command>`. This includes `npm run build`, `vite build`, full `vitest run` suites, `npm test`, the viewer e2e, any Playwright/headless-Chromium run (software WebGL is very CPU-hungry), acceptance scripts, and fresh-copy installs. The wrapper takes a machine-wide lock (one heavy job at a time across all projects), runs on 2 cores at nice 10, starts below 75 C and pauses at 84 C.
- A single small test file (`npx vitest run path/to/one.test.ts`), tsc on one package, and quick file reads do not need the wrapper.
- Never run builds or tests in parallel, never pass `-j`/`--max-workers` above 2, and do not wrap commands in `timeout` (a thermal pause would eat the clock).
- Keep screenshot loops short: at most one headless browser at a time, and close it as soon as the screenshot is taken.
- Never use `pkill -f`/`killall` with name patterns; stop processes you started by PID.
