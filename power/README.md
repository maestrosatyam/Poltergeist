# Poltergeist Power

This power adds Poltergeist monitoring and replay capabilities to Kiro.

## What it includes

- **Medium MCP server**: Query session events, wards, and agent activity
- **Ward protection steering**: Guidance to check wards before editing protected paths
- **Init skill**: One-command setup via `npx poltergeist init`

## Installation

Install this power from the Kiro IDE powers panel or via CLI:

```bash
kiro-cli powers install ./power
```

## Getting started

After installing the power, initialize Poltergeist in your workspace:

1. Ask Kiro: "Initialize Poltergeist" (invokes the `poltergeist-init` skill)
2. Or run directly: `npx poltergeist init`

This creates the `.poltergeist/` directory, installs hooks, and starts recording agent activity.

## Viewing sessions

To replay recorded sessions in the haunted mansion viewer:

```bash
npx poltergeist watch
```

Open the displayed URL to see real-time agent activity as ghosts moving through rooms.

## Protecting paths with wards

Define wards in `.poltergeist/wards.json` to protect critical paths:

```json
{
  "wards": [
    {
      "name": "production",
      "paths": ["infra/prod", "config/prod.yml"]
    }
  ]
}
```

Compile the wards:

```bash
npx poltergeist compile
```

Kiro will now ask for permission before writing to any file under these paths.

## MCP tools

When this power is active, the Medium MCP server provides:

- `list_sessions`: List all recorded sessions
- `list_wards`: Show active ward definitions
- `list_blocks`: Find ward block events in a session
- `who_touched`: See which agents modified a file
- `session_summary`: Get a high-level overview of a session

Use these tools to investigate agent behavior or audit session activity.
