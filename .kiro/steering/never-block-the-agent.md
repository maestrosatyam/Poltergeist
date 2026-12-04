---
inclusion: always
---

# Never Block the Agent

The collector MUST NOT interfere with Kiro's execution. Only wards may block, and only when the user has configured them to do so.

## Collector Rules

- `poltergeist-hook` MUST exit with code 0 in all cases, including internal errors.
- If normalisation fails, write the error to `.poltergeist/collector-errors.log` and exit 0. Never let an exception propagate to a non-zero exit.
- If the append to `.poltergeist/events.jsonl` fails (disk full, permission error, etc.), write the error to `.poltergeist/collector-errors.log` and exit 0.
- Measured wall-clock time from stdin close to process exit: ~200 ms p95 (see `packages/collector/LATENCY.md`). This includes Node.js process startup (~155 ms p95) plus collector overhead (~43 ms). No network calls, no expensive computation, no waiting for locks beyond a brief file-open timeout.
- The collector MUST write only inside `.poltergeist/`. It MUST NOT read or write any other part of the repository.

## Ward Rules

- `poltergeist-ward` MAY exit with code 2 to block a tool call, but only when a ward rule explicitly matches.
- When blocking, the stderr reason MUST be a single line addressed to the agent in this form: `Blocked by ward '<name>': <action> under <path> is not allowed. Ask the user.` or `Blocked by ward '<name>': <action> under <path> is not allowed. Run: poltergeist allow <path>`
- The reason must tell the agent what was blocked and that it should ask the user, so the agent can recover gracefully rather than retrying in a loop.
- Wards MUST log every decision (block or allow) as a NormalisedEvent before exiting.
- **Fail-closed on errors:** If the ward encounters an internal error (e.g., cannot read `wards.json`, missing ward package), it MUST exit 2 (block) rather than exit 0 (allow), to prevent agents from exploiting configuration errors to bypass wards.
- The stable `--all` hook wrapper checks the ward exit code and blocks if the ward package is missing.

## Rationale

A collector that exits non-zero breaks the agent's tool call and corrupts the session. A ward that blocks without a clear reason causes the agent to retry endlessly. Both failures are worse than missing a log entry.

However, a ward that _allows_ on error (fail-open) would let agents disable wards by deleting configuration files. Therefore, the ward fails _closed_ (blocks on error), while the collector fails _open_ (never blocks).
