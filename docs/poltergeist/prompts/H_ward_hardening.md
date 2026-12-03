Harden the guardrail. An independent review (findings verified by running the built CLIs against a scratch repo) found that the ward currently fails open in normal use. Fix every item below in packages/ward, packages/schema, packages/collector and packages/compiler (only these), with a regression test for each, then re-run all their suites. Read the current code first; another session just added build/bin config.

Critical
1. ward/src/index.ts ~L423: main() only runs when argv[1] ends with 'index.js', so through the npm bin symlink (`poltergeist-ward`) it exits 0 and checks nothing. Run main() unconditionally in the bin entry (keep the library export side-effect free by splitting bin and library modules).
2. ward ~L400: uses `require` in an ESM package; the catch swallows it, the .git search never works, repoRoot falls back to process.cwd(), wards.json is not found and calls are allowed when the hook runs from a subdirectory. Find the repo root from the event's `cwd` (walk up to the dir containing .poltergeist/wards.json or .git) with imported fs functions.

High
3. execute_bash: honour tool_input.cwd (relative to event cwd) when resolving tokens. `{"command":"rm -rf prod.tf","cwd":"infra"}` must block.
4. Resolve relative tool paths against the event's cwd, not process.cwd(); `cwd=/repo/sub` + `../infra/x` must block.
5. Tokeniser: split on shell operators and redirections (; && || | > >> < & newline), handle `--opt=path`, `cd <warded> ; <anything>` and `cd <warded> && ...`, quotes, and do not turn backslashes into slashes (treat as escapes). Must block: `echo x>infra/x`, `cd infra;rm -rf .`, `cd infra&&rm x`, `sed --in-place=infra/x`, `rm in\fra/x`. Document remaining heuristic limits (globs like infr*, $VARS, eval, scripts) in packages/ward/README.md and in the block message help text.
6. Fail closed for a guardrail: corrupt/missing wards.json when a ward hook is installed, unknown ward id, unparsable stdin, invalid id -> exit 2 with a clear reason ("Poltergeist ward could not verify this call: <reason>. Fix .poltergeist/wards.json or run `poltergeist init`."). Missing wards.json with no wards configured at all is the only allow case. Never crash with exit 1 (wards.json `{}`/`null`, `"paths":"infra"` must be handled).
7. Self-protection: wards always also protect `.poltergeist/wards.json` and `.kiro/hooks/` from write tools and shell commands (an agent must not be able to disarm its own guardrail). Document it.
8. Deleting an ancestor of a warded directory (`delete_file <repo root>`, `rm -rf .`, `rm -rf infra/..`) must block.
9. Privacy: the ward_block/ward_allow event must not contain the command text; log the matched warded path(s) only, normalised with parse() conventions (repo-relative, session id from the event). 
10. Case: on case-insensitive filesystems (darwin, win32) compare case-insensitively; keep case-sensitive on linux.

Medium/low
11. schema parse(): `{"cwd":{"toString":1}}` throws; guard every String() conversion. Use Object.hasOwn for lookup tables (`hook_event_name:"constructor"`, `tool_name:"toString"` currently produce functions). Never throw.
12. schema attribute(): deep-copy agent objects; do not mutate input.
13. schema: event without cwd keeps absolute home paths; store them as "<outside>/basename" instead of leaking absolute paths.
14. collector: stdin truncated at 64 KiB (buffer growth bug) -> read all stdin; seq must use ts*1000 + counter like schema (currently ts*10000, unsafe); never copy stdin text into collector-errors.log (log error class and length only).

Tests
15. Replace vacuous/circular property tests with real ones: ward Property 4 generator must produce matching cases a good fraction of the time (build paths from the warded dirs) and the oracle must be independent (segment array comparison written separately); Property 5 oracle must not reuse tokenizeCommand/matchesWard — use a small table of hand-written command templates instantiated by the generator; add schema Property 1/2 as fast-check properties (fc.jsonValue(), fc.anything(), adversarial keys like constructor/__proto__/toString); add Property 3 (attribute bracketing) as a property; make compiler tests deterministic with fast-check (no Math.random) and make Property 6 a real round-trip (compileAllWards -> parse hook file -> extract ward ids -> evaluate with ward logic == evaluate with wards.json directly, for generated wards and tool calls). numRuns >= 300 each.
16. Collector tests must build first (or test src), and the latency test must not write "PASS" before asserting; LATENCY.md is written by a separate script, not the test.

Done check: for p in schema collector ward compiler; do (cd packages/$p && npm run build && npx vitest run) || exit 1; npx tsc --noEmit -p packages/$p || exit 1; done; then demonstrate with the BUILT bin through a symlink: create /tmp/wardcheck with .poltergeist/wards.json warding infra/, a symlink to the ward bin, and show exit codes for 8 cases (fs_write infra/a -> 2, fs_write infra2/a -> 0, rm in subdir via cwd -> 2, echo x>infra/x -> 2, corrupt wards.json -> 2, write .poltergeist/wards.json -> 2, rm -rf . -> 2, from a subdirectory cwd -> 2). Paste the table. Do not run npm install. Do not touch other packages.

Additional notes from we (2026-12-03 07:55):
- The compiler suite currently fails intermittently ("generates unique ward IDs" / Math.random). Item 15 fixes this; run the compiler suite 5 times in a row to prove it is no longer flaky.
- Latency: on this machine bare `node -e 0` takes ~130 ms; the built collector takes ~160 ms. Rewrite LATENCY.md (via a separate script, not the test) to report collector p95 AND bare-node p95 measured the same way, and state plainly that the 100 ms target is not met because Node startup alone exceeds it here; do not change the target or fake numbers.
- The ward bin must also be fast; measure ward p95 the same way and include it.
