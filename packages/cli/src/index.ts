#!/usr/bin/env node
/**
 * Poltergeist CLI
 * 
 * Entry point for the poltergeist command-line tool.
 * Provides init, export, watch, and run subcommands.
 */

import { init } from './init.js'
import { exportSession, exportWindow } from './export.js'
import { listSessions } from './sessions.js'
import { watch, parseWatchArgs } from './watch.js'
import { run, parseRunArgs } from './run.js'
import { doctor } from './doctor.js'
import { allow } from './allow.js'
import { listWards } from './ward-list.js'
import { removeWard } from './ward-remove.js'

const args = process.argv.slice(2)
const command = args[0]

function showHelp() {
  console.log('Usage: poltergeist <command> [options]')
  console.log('')
  console.log('Commands:')
  console.log('  init              Set up Poltergeist in the current workspace')
  console.log('  doctor            Run diagnostic checks')
  console.log('  allow <path>      Allow one write to a path (human-only, 15-minute pass)')
  console.log('  export <session>  Export a session replay to a .jsonl file')
  console.log('  export --since <time> --until <time> [options]')
  console.log('                    Export multi-session window')
  console.log('  sessions          List all sessions in the event log')
  console.log('  watch [--port N]  Start live viewer server (default port 7777)')
  console.log('  run -- <args>     Run kiro-cli with Poltergeist logging')
  console.log('  ward list         List all configured wards')
  console.log('  ward rm <id>      Remove a ward by ID')
  console.log('')
  console.log('Use "poltergeist <command> --help" for more information about a command.')
}

function showExportHelp() {
  console.log('Usage: poltergeist export <session> [options]')
  console.log('   or: poltergeist export --since <time> --until <time> [options]')
  console.log('')
  console.log('Export session replay(s) to .jsonl file(s)')
  console.log('')
  console.log('Single session options:')
  console.log('  <session>              Session ID or unique prefix')
  console.log('  --out <dir>            Output directory (default: current directory)')
  console.log('  --manifest <path>      Update manifest file with entry metadata')
  console.log('  --description <text>   Description for manifest entry')
  console.log('')
  console.log('Multi-session window options:')
  console.log('  --since <time>         Start time (ISO string or epoch milliseconds)')
  console.log('  --until <time>         End time (ISO string or epoch milliseconds)')
  console.log('  --sessions <id1,id2>   Comma-separated session IDs or prefixes to include')
  console.log('  --name <slug>          Output filename slug (default: window-<since>-<until>)')
  console.log('  --out <dir>            Output directory (default: current directory)')
  console.log('  --manifest <path>      Update manifest file with entry metadata')
  console.log('  --description <text>   Description for manifest entry')
}

function showWatchHelp() {
  console.log('Usage: poltergeist watch [options]')
  console.log('')
  console.log('Start live viewer server')
  console.log('')
  console.log('Options:')
  console.log('  --port <number>  Server port (default: 7777)')
}

function showRunHelp() {
  console.log('Usage: poltergeist run -- <kiro-cli args>')
  console.log('')
  console.log('Run kiro-cli with Poltergeist logging enabled')
  console.log('')
  console.log('Example:')
  console.log('  poltergeist run -- chat --v3 --trust-workspace')
}

function showSessionsHelp() {
  console.log('Usage: poltergeist sessions')
  console.log('')
  console.log('List all sessions found in .poltergeist/events.jsonl')
}

function showInitHelp() {
  console.log('Usage: poltergeist init')
  console.log('')
  console.log('Set up Poltergeist in the current workspace')
  console.log('Creates .poltergeist/ directory and installs hooks')
}

function showDoctorHelp() {
  console.log('Usage: poltergeist doctor')
  console.log('')
  console.log('Run diagnostic checks on Poltergeist installation')
}

function showAllowHelp() {
  console.log('Usage: poltergeist allow <path>')
  console.log('')
  console.log('Allow one write to a warded path')
  console.log('')
  console.log('This command creates a one-time pass that expires in 15 minutes.')
  console.log('The next write to this exact path will be allowed, then the pass is consumed.')
  console.log('')
  console.log('Human-only guardrails:')
  console.log('  - Must be run in an interactive terminal (TTY), not from scripts or pipes')
  console.log('  - Cannot be run from within a Kiro session (checks ancestor processes)')
  console.log('  These guardrails prevent agents from approving themselves.')
}

function showWardHelp() {
  console.log('Usage: poltergeist ward <subcommand>')
  console.log('')
  console.log('Subcommands:')
  console.log('  list         List all configured wards')
  console.log('  rm <id>      Remove a ward by ID')
}

async function main() {
  // Handle top-level --help or -h
  if (command === '--help' || command === '-h') {
    showHelp()
    process.exit(0)
  }

  if (!command) {
    console.error('Usage: poltergeist <command> [options]')
    console.error('Commands:')
    console.error('  init              Set up Poltergeist in the current workspace')
    console.error('  doctor            Run diagnostic checks')
    console.error('  allow <path>      Allow one write to a path (human-only, 15-minute pass)')
    console.error('  export <session>  Export a session replay to a .jsonl file')
    console.error('  export --since <time> --until <time> [options]')
    console.error('                    Export multi-session window')
    console.error('  sessions          List all sessions in the event log')
    console.error('  watch [--port N]  Start live viewer server (default port 7777)')
    console.error('  run -- <args>     Run kiro-cli with Poltergeist logging')
    console.error('  ward list         List all configured wards')
    console.error('  ward rm <id>      Remove a ward by ID')
    process.exit(1)
  }

  // Handle command-level --help or -h
  if (args.length > 1 && (args[1] === '--help' || args[1] === '-h')) {
    switch (command) {
      case 'export':
        showExportHelp()
        break
      case 'watch':
        showWatchHelp()
        break
      case 'run':
        showRunHelp()
        break
      case 'sessions':
        showSessionsHelp()
        break
      case 'init':
        showInitHelp()
        break
      case 'doctor':
        showDoctorHelp()
        break
      case 'allow':
        showAllowHelp()
        break
      case 'ward':
        showWardHelp()
        break
      default:
        console.error(`Unknown command: ${command}`)
        process.exit(1)
    }
    process.exit(0)
  }

  try {
    switch (command) {
      case 'init':
        await init()
        break
      case 'doctor':
        await doctor()
        break
      case 'allow':
        if (args.length < 2) {
          console.error('Usage: poltergeist allow <path>')
          process.exit(1)
        }
        await allow(args[1])
        break
      case 'ward': {
        if (args.length < 2) {
          console.error('Usage: poltergeist ward <subcommand>')
          console.error('Subcommands: list, rm <id>')
          process.exit(1)
        }
        const wardSubcommand = args[1]
        if (wardSubcommand === 'list') {
          await listWards()
        } else if (wardSubcommand === 'rm') {
          if (args.length < 3) {
            console.error('Usage: poltergeist ward rm <id>')
            process.exit(1)
          }
          await removeWard(args[2])
        } else {
          console.error(`Unknown ward subcommand: ${wardSubcommand}`)
          process.exit(1)
        }
        break
      }
      case 'sessions':
        await listSessions()
        break
      case 'export':
        // Check if this is a window export (--since/--until) or single session
        const hasWindowArgs = args.some(arg => arg === '--since' || arg === '--until')
        if (hasWindowArgs) {
          await exportWindow(args.slice(1))
        } else {
          if (args.length < 2) {
            console.error('Usage: poltergeist export <session> [--out <dir>]')
            console.error('   or: poltergeist export --since <time> --until <time> [options]')
            process.exit(1)
          }
          await exportSession(args[1], args)
        }
        break
      case 'watch': {
        const watchOpts = parseWatchArgs(args.slice(1))
        await watch(watchOpts)
        break
      }
      case 'run': {
        const runOpts = parseRunArgs(args.slice(1))
        await run(runOpts)
        break
      }
      default:
        console.error(`Unknown command: ${command}`)
        process.exit(1)
    }
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
}

main()
