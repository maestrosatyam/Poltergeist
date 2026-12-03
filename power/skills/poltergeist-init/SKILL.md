---
name: poltergeist-init
description: Initialize Poltergeist in the current workspace by running `npx poltergeist init`. Use when setting up Poltergeist for the first time or when the user asks to install or enable Poltergeist.
---

# Initialize Poltergeist

This skill sets up Poltergeist in the current workspace, installing hooks and creating the `.poltergeist/` directory structure.

## What it does

Running `npx poltergeist init` performs the following:

1. Creates the `.poltergeist/` directory if it doesn't exist
2. Installs the collector hook at `.kiro/hooks/poltergeist-collector.json`
3. Creates an empty `wards.json` file for ward definitions
4. Creates `events.jsonl` to store normalised events
5. Sets up the directory structure for ACP stream logs

## Steps

1. Verify you are in the workspace root directory
2. Run the following command:
   ```bash
   npx poltergeist init
   ```
3. Confirm that the following files and directories were created:
   - `.poltergeist/` directory
   - `.poltergeist/events.jsonl`
   - `.poltergeist/wards.json`
   - `.kiro/hooks/poltergeist-collector.json`

## What gets installed

The collector hook runs on every Kiro tool call, capturing:
- File reads and writes
- Shell commands
- Sub-agent invocations
- Session start and stop events
- User prompts (opt-in via `POLTERGEIST_LOG_PROMPTS`)

The hook runs in the background and never blocks Kiro from proceeding. All captured events are written to `.poltergeist/events.jsonl` in a normalised format.

## After initialization

After running `npx poltergeist init`, Poltergeist starts recording immediately. To view what's being recorded, run:

```bash
npx poltergeist watch
```

This opens a local viewer where you can see agent activity in real-time as a haunted mansion visualization.

## Ward protection

To protect specific paths from accidental modification, define wards in `.poltergeist/wards.json`:

```json
{
  "wards": [
    {
      "name": "production-config",
      "paths": ["infra/prod"]
    }
  ]
}
```

Then compile the wards to a hook:

```bash
npx poltergeist compile
```

The ward hook will block any write to files under `infra/prod/` unless explicitly approved by the user.
