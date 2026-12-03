---
inclusion: always
---

# Never Block the Agent

The collector MUST NOT interfere with Kiro's execution. Only wards may block, and only when the user has configured them to do so.

## Collector Rules

- `poltergeist-hook` MUST exit with code 0 in all cases, including internal errors.
- If normalisation fails, write the error to `.poltergeist/collector-errors.log` and exit 0. Never let an exception propagate to a non-zero exit.
- If the append to `.poltergeist/events.jsonl` fails (disk full, permission error, etc.), write the error to `.poltergeist/collector-errors.log` and exit 0.
- Target wall-clock time from stdin close to process exit: under 50 ms. No network calls, no expensive computation, no waiting for locks beyond a brief file-open timeout.
- The collector MUST write only inside `.poltergeist/`. It MUST NOT read or write any other part of the repository.

## Ward Rules

- `poltergeist-ward` MAY exit with code 2 to block a tool call, but only when a ward rule explicitly matches.
- When blocking, the stderr reason MUST be a single line addressed to the agent in this form: `Blocked by ward '<name>': <action> under <path> is not allowed. Ask the user.`
- The reason must tell the agent what was blocked and that it should ask the user, so the agent can recover gracefully rather than retrying in a loop.
- Wards MUST log every decision (block or allow) as a NormalisedEvent before exiting.
- If the ward encounters an internal error (e.g., cannot read `wards.json`), it MUST exit 0 (allow) rather than exit 2 (block), to avoid silently stopping the agent on a configuration error.

## Rationale

A collector that exits non-zero breaks the agent's tool call and corrupts the session. A ward that blocks without a clear reason causes the agent to retry endlessly. Both failures are worse than missing a log entry or missing a block.
