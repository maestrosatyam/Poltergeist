Harden packages/cli and packages/medium-mcp (only these two packages). An independent reviewer probed the built CLIs live against a scratch repo; every finding below was reproduced. Fix each with a regression test, keep existing tests green. Other sessions are editing ward/schema/collector/compiler/viewer — do not touch them; where a fix seems to need schema, solve it inside cli/mcp.

High
1. watch.ts ~555-583: the /ws upgrade does not check Origin; any website can open ws://127.0.0.1:<port>/ws and read the live activity stream (cross-site WebSocket hijacking). Require Origin to equal the server's own origin (http://127.0.0.1:<port> or http://localhost:<port>) AND require the token (as a query param or Sec-WebSocket-Protocol) on upgrade; reject otherwise.
2. watch.ts 357 & 567: `new URL(...)` runs before the Host check; `Host: localhost:x.evil.com` throws ERR_INVALID_URL and crashes the process. Validate Host first with a strict regex including the exact port; wrap request handling so no input can crash the server.
3. Tailer (253-300): overlapping async checkForNewLines calls re-read the same range: 5000 appends produced 348,060 WS messages and RSS 1.6 GB. Make tailing single-flight (serialise reads, update position before awaiting, coalesce fs.watch events), exactly-once delivery; test with 5000 rapid appends -> exactly 5000 messages per client.
4. Tailer stops forever if events.jsonl is deleted/recreated or atomically replaced (fs.watch stays on the dead inode). Watch the directory, detect inode change/truncation, reopen from 0.
5. wards.json races: 20 concurrent POST /api/wards kept 1-2 wards and once corrupted the file; afterwards loadWards returns [] and the next POST overwrites all wards. Same in medium-mcp add_ward. Fix: in-process mutex/queue + atomic write (write temp file, fsync, rename); if wards.json exists but cannot be parsed/validated, REFUSE to write (return an error explaining how to fix) instead of overwriting. Generate the hook file first (compile) and write both files only if compile succeeds (temp+rename for both), so wards.json and the hook file never disagree. Create .poltergeist/ and .kiro/hooks/ if missing.
6. run.ts 36-42: uses `require` in ESM; ReferenceError is swallowed so it always prints "kiro-cli not found". Use proper ESM (which-style PATH lookup with fs.access), and only print not-found when it is truly missing.
Medium
7. run.ts: sessionId from the stream is used in a file path ("../../../pg-escape" escaped the repo). Validate ^[A-Za-z0-9_-]{1,128}$ else use a generated id.
8. run.ts: process.exit before the write stream flushes -> ACP tee truncated (0 bytes). Await 'finish' before exiting; propagate kiro-cli's exit code.
9. Privacy: lines that already look normalised (v===1) are passed through unchanged, so extra fields (prompt, tool_input, command, detail with secrets) leak via /api/events and WS. Whitelist output fields for every event: v, seq, ts, source, session, agent{kind,id,name}, kind, tool, op, paths, ok; drop detail unless it is one of a small fixed set of system strings you define.
10. /api/events?after: raw hook lines get a fresh wall-clock seq/ts per request so the cursor never advances. Normalise once at read time using the line's own _ts/_t (or line index) so seq is stable across requests; invalid `after` -> 400.
11. medium-mcp index.ts ~77 runs parse() on already-normalised events and mangles them (session '', kind unknown), so who_touched/session_summary/list_blocks miss them (including ward_block events). Detect v===1 lines and use them as-is (after the same whitelist).
12. Path validation for POST /api/wards and add_ward (watch 188-200, 455; mcp 152-174): reject non-string or over-120-char names (strip control chars), empty paths, control chars incl. NUL/newline, drive letters, `~`, absolute paths, `..` segments (but allow names like `a..b`), globs; resolve symlinks (realpath) and require the result inside the repo; max 50 paths; dedupe.
13. Write-before-compile inconsistency (watch 221-227, mcp add_ward): covered by 5.
Low
14. Remove WS subscriber callbacks on close (leak).
15. Body limit must count bytes; buffer Buffers and decode once.
16. Check Host port exactly; compare token with crypto.timingSafeEqual.
17. Add X-Frame-Options: DENY and a CSP (default-src 'self'; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline') to served HTML.
18. Accept `application/json; charset=utf-8`.
19. MCP ward ids: ensure uniqueness against existing ids (retry).
20. run: strip ANSI/control sequences from echoed assistant text.
Build: `npm run build -w @poltergeist/cli` fails with TS5055 because src/watch.test.ts and src/index.test.ts import ../dist/*.js — tests must import from src (or exclude tests from the build tsconfig). The build must pass.

Done check: npm run build -w @poltergeist/cli && npm run build -w @poltergeist/medium-mcp && (cd packages/cli && npx vitest run) && (cd packages/medium-mcp && npx vitest run) && npx tsc --noEmit -p packages/cli && npx tsc --noEmit -p packages/medium-mcp. Then demonstrate live with the BUILT bin in a scratch git repo under /tmp: start watch on a free port and show (a) foreign-Origin WS upgrade rejected, (b) malformed Host returns 403 without crashing (server still answers /api/health afterwards), (c) 2000 rapid appends -> exactly 2000 WS messages, (d) 20 concurrent valid POSTs -> 20 wards and a matching hook file, (e) `poltergeist run -- --help` finds kiro-cli. Kill servers. Paste results. Do not run npm install.
