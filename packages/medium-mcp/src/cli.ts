#!/usr/bin/env node
/**
 * CLI entry point for the Poltergeist Medium MCP server
 */

import { main } from "./index.js"

main().catch((error) => {
  console.error("Fatal error:", error)
  process.exit(1)
})
