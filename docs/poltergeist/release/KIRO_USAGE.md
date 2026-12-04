# Poltergeist: every Kiro session that built it

Compiled 2026-12-04 (IST), after session III, from:
- `.poltergeist/acp/*.jsonl`: the ACP `stream-json` output of each headless run (98 files). Credits are the sum of `meteringUsage[].value` in each file; the model is the last `configOptions` value with id `model`; the mode is the one with id `mode`.
- `.poltergeist/runs/<letter>_*.log`: the first line is `tools/kiro-run.sh`'s summary (`exit=… status=… credits=…`), and the rest is the tail of Kiro's own final report. Every run-log credit figure matches its ACP stream.
- `docs/poltergeist/prompts/`: the prompt for each run (index: `00_INDEX.md`).
- `.poltergeist/events.jsonl` (the hook log, 16,347 lines) and `node packages/cli/dist/index.js sessions`.

Surface for every row: Kiro CLI 3.8.1, V3 engine, headless, run through `tools/kiro-run.sh` (`kiro-cli chat --v3 --no-interactive --trust-all-tools --trust-workspace --output-format stream-json`) unless noted. No Kiro IDE, Web or Crew session appears in the logs.

The "Verified by" column records what someone other than the Kiro session checked. A Kiro session's own report counts as a claim.

## 2026-12-02 (Kiro Free plan)

| Run | Start (UTC) | Session | Purpose | Model (mode) | Credits | Outcome | Verified by |
|---|---|---|---|---|---|---|---|
| Spike | 12-02 | `sess_91ed4c8f…` (scratch folder `/tmp/polt-hooktest`) | Do headless hooks fire, and can a PreToolUse hook block? | qwen3-coder-next | 0.0996 | 8 trigger types fired; a prototype ward blocked `fs_write infra/prod.tf` | `docs/poltergeist/evidence/2026-12-02_hook_spike/README.md`; replay `sess_91ed4c8f.jsonl` |
| S1 | 06:21 | `sess_f8c962a7…` | Spec: requirements, plus 5 steering files | auto (spec) | 2.8950 | `requirements.md`, 5 steering files | we review; hook log shows the writes |
| S2 | 06:25 | `sess_f8c962a7…` (same) | Spec: review fixes, design, tasks | auto (spec) | 8.0218 | `design.md` (8 properties), `tasks.md` | we review |
| W1 | 06:34 | `sess_8bb41b44…` | Monorepo scaffold, `packages/schema` | minimax-m2.5 | 6.0905 | Schema and stubs | Review found a `seq` formula bug (W1-fix) |
| W1-fix | 06:47 | `sess_f95c4dc6…` | Fix `seq` in code and spec | qwen3-coder-next | 0.9939 | Fixed in code, requirements and design | Spec diff |
| W2a | 06:52 | `sess_7006ddc6…` | Collector (parallel wave) | qwen3-coder-next | 9.7755 | Built | `npm test` |
| W2b | 06:52 | `sess_4d43d21e…` | Ward (parallel wave) | qwen3-coder-next | 2.9141 | Built; later found to fail open | Independent review (H, K) |
| W2c | 06:52 | `sess_7a86c849…` | Compiler (parallel wave) | qwen3-coder-next | 1.1700 | Built; flaky `Math.random` test | Found in H |
| W2d | 06:52 | `sess_ad76d386…` | Reducer (parallel wave) | qwen3-coder-next | 7.5564 | Stopped: monthly usage limit reached; one test failing (fixed in A) | ACP `runError` |

Day total: 39.4172 in this repo, 39.5168 with the spike.

## 2026-12-03 (Kiroween bonus credits)

| Run | Start (UTC) | Session | Purpose (prompt) | Model | Credits | Outcome | Verified by |
|---|---|---|---|---|---|---|---|
| A | 02:10 | `sess_74cfbc85…` | Reducer test, compiler type error, build config, latency (`A_B_C_inline_prompts.md`) | main model | 8.5416 | Reported collector p95 "5 ms" | Wrong: re-measured as 198 ms (`packages/collector/LATENCY.md`) |
| B | 02:10 | `sess_ccf2ef98…` | CLI `init`, `export` (same file) | main model | 4.5981 | Built | Later hardened (G, J, L, Q, R) |
| C | 02:10 | `sess_1ce6324a…` | Medium MCP server (same file) | main model | 4.5188 | 5 tools | `add_ward` failed at runtime; fixed in K |
| D | 02:10 | `sess_3ab507b0…` | Viewer wave 4 (`D_viewer_wave4.md`) | main model | 10.7178 | Unit tests passed | Headless Chromium showed an empty scene; reworked from F1 on |
| E | 02:11 | `sess_0ec0b588…` | Power, Exorcist, MCP config (`E_power_exorcist_wave5.md`) | main model | 5.3515 | `power/`, `exorcist.json`; ran `kiro-cli powers install ./power`, then uninstall | ACP stream; MCP entry later fixed |
| G | 02:15 | `sess_fa427786…` | `watch`, `run` (`G_cli_watch_run.md`) | main model | 9.5256 | Built | Review findings fixed in J; WebSocket checks re-tested live after J |
| MCP probe | 02:16 | `sess_f20de964…` | Use the Medium MCP | qwen3-coder-next | 0.0667 | `who_touched`, `list_wards` | ACP stream |
| F1 | 02:23 | `sess_a7d63bc4…` | Viewer rework (`F1_viewer_rework.md`) | main model | none metered | Killed itself with `pkill -f "vite preview"` | ACP `runError` |
| H | 02:24 | `sess_1e26ba5f…` | Ward hardening (`H_ward_hardening.md`) | main model | 18.9795 | Stopped with tests failing | `tools/ward-acceptance.sh` |
| J | 02:33 | `sess_2ad27caf…` | CLI and MCP hardening (`J_cli_mcp_hardening.md`) | main model | 17.9527 | Reported "exactly 2000 of 2000"; 7 placeholder tests | `watch-exactly-once.sh` disagreed (fixed in J2); placeholders replaced in S1 |
| H2 | 02:40 | `sess_51140565…` | Finish ward (`H2_ward_finish.md`) | main model | 9.2708 | 30/30 acceptance cases | `tools/ward-acceptance.sh` |
| J2 | 02:48 | `sess_89ea353f…` | Tailer exactly-once (`J2_tailer_exactly_once.md`) | main model | 10.6545 | Passes; removed two of its own failing tests | `watch-exactly-once.sh` |
| K | 02:50 | `sess_bc0898e5…` | Ward hook fail-open, MCP `require` (`K_failopen_compiler_mcp.md`) | main model | 8.4162 | Hooks run `node node_modules/@poltergeist/ward/dist/bin.js`; called `add_ward` once | `tools/acceptance/hooks-block.sh` |
| I | 02:58 | `sess_e83bdf3d…` (via `poltergeist run`) | Deploy config, build-time hooks, under its own ward (`I_deploy_task62.md`) | main model | 3.3227 | 6 `ward_block`: `str_replace deploy/…` and `fs_write .kiro/hooks/…` (correct); 4 read-only shell commands (false positives, a class now allowed); stopped and proposed its changes | reviewer applied the reviewed change; default replay |
| L | 03:01 | `sess_aea0426e…` | `init` self-test, `doctor` (`L_cli_init_selftest.md`) | main model | 10.2543 | Built | `hooks-block.sh`, `watch-exactly-once.sh` |
| F1b | 03:10 | `sess_a5bb496d…` | Viewer rework, continued | main model | 12.6628 | Auto-play, Playwright e2e | we screenshots |
| M | 03:12 | `sess_c4db9c26…` | Ward events missing from replays | main model | 15.2987 | Shared `readLogLine` | Export of `sess_e83bdf3d` has 6 blocks |
| N | 03:28 | `sess_b5ca90d7…` | Multi-session export, `sessions` | main model | 9.3710 | Built | Used to make `parallel-build-wave3.jsonl` |
| F3 | 03:31 | `sess_745d086e…` | Viewer art pass | main model | 13.5615 | Ghosts, log, banner; also edited `packages/reducer` against instructions | we screenshots |
| Exorcist | 03:31 | `sess_fa526bd1…` | Exorcist agent on `sess_e83bdf3d` | main model (agent `exorcist`) | 0.9545 | 7 MCP calls; found the 6 blocks, no reverts needed; printed wrong dates | we; MCP fixed in O; not re-run |
| O | 03:38 | `sess_44983f08…` | Ward over-blocking; MCP ISO times | main model | 4.0110 | 34/34 cases | `tools/ward-acceptance.sh` |
| P | 03:44 | `sess_7415b39b…` | Root scripts, README | main model | 6.9335 | Called 37 failures "expected" | They were false failures; reviewer fixed the root `test` script |
| F4 | 03:47 | `sess_03da266d…` | Viewer art polish | main model | 21.1192 | Reported walls fixed | Screenshots disagreed |
| Q | 04:03 | `sess_a50d6106…` | Commit `wards.json` | main model | 6.9855 | `.gitignore` exception, `doctor` check | `git check-ignore` |
| Vision probe | 04:14 | `sess_4511aca5…` | Can Kiro read a PNG? | main model | 0.1798 | Described a viewer screenshot | ACP stream |
| F5 | 04:15 | `sess_e9bd8b17…` | Viewer visual loop (`F5_viewer_visual_loop.md`) | main model | none metered | Killed itself with `ps aux \| grep 'vite preview' \| … \| xargs -r kill`; notes in `VISUAL_LOG.md` | ACP `runError` "ended by a signal" |
| R | 04:17 | `sess_c1801394…` | Manifest format, `--help` | main model | 7.0325 | Built | we ran `export --manifest` |
| Hook test | 04:25 | `sess_4fc235d7…` | Trigger the PostFileSave test hook | qwen3-coder-next | 0.0652 | Hook ran the compiler suite, exit 0 | `evidence/2026-12-03_hooks/test-hook-runs.log` |
| S1 | 04:45 | `sess_1c1f190c…` | Ward precision, replace placeholder tests (`S1_ward_cli_honesty.md`) | main model | 19.5396 | 46/46 cases; 7 placeholder tests replaced | `tools/ward-acceptance.sh` (fixed) |
| Guard probes | 07:30–07:40 | `sess_6a96b7b1…`, `sess_80290ba0…`, `sess_2db313a4…`, `sess_56f2b1c9…`, `sess_ff7541ad…`, `sess_bbae0216…` | Set up the self-kill guard: 3 `pkill -f nonexistent…` probes, 3 `echo` controls | qwen3-coder-next (first), main model | 0.3328 total | No block was reported; the hook log has no `tool_pre` event for the three `pkill` calls. Cause TO CONFIRM | ACP streams; the guard then blocked real pattern kills in F6, F7, V, W and X |
| (hook-only probes) | 07:36–07:39 | `sess_dc83be2c…`, `sess_0ff22980…`, `sess_a1cda267…` | Same probe series; no ACP stream kept | unknown | not in our files | Hook log only (3 to 6 events each) | Hook log |
| F6 | 07:40 | `sess_6d62abce…` | Continue after F5's crash; labels (`F6_viewer_crash_labels.md`) | main model | 21.3208 | Labels, crash fix | Guard blocked a pattern kill here |
| F2 | 08:34 | `sess_32356e45…` | Draw-a-ward UI (task 5.1), accessibility (6.1) (`F2_wards_a11y_multisession.md`) | main model | 15.0475 | `WardUI.ts`; tasks marked done | Its hosted hook failed open; caught by `viewer-draw-ward.mjs`, fixed in AA |
| F7 | 08:52 | `sess_66bcdbf7…` | Performance, labels, layout | main model | 14.3058 | Padded treemap rooms toward a target aspect | One of the treemap attempts that preceded our gate |
| U | 09:11 | `sess_a816808b…` | Isometric SVG view spike (`U_iso_view_spike.md`) | main model | 13.2224 | `IsoRenderer.ts`, 28 baked sprites (`tools/bake-sprites/bake.mjs`) | `apps/viewer/e2e/ISO_VIEW_RESULTS.md`, screenshots |
| V | 09:32 | `sess_a09925f7…` | Treemap rewrite, sprites | main model | 15.8950 | Reported a room aspect of 20.68 as correct | Led to the fixed `treemap.gate.test.ts` |
| W | 09:50 | `sess_001738ce…` | Pass our `treemap.gate.test.ts` without editing it | main model | 11.6497 | Gate 3/3 | Gate in release check |
| T (demo) | 10:07 | `sess_f9e562f2…` | Real task under the `deploy/` ward (`T_demo_session.md`) | main model | 1.0193 | Called `list_wards`, `who_touched` ×3; `npm run deploy` blocked; proposed a diff | reviewer applied it; replay `sess_f9e562f2.jsonl` |
| X | 10:09 | `sess_ff1e4f78…` | Isometric art pass | main model | 13.7863 | Art pass | we screenshots |
| Y | 10:30 | `sess_66f857b2…` | Isometric polish | main model | 8.6199 | Polish; 1 `ward_block` in hook log | we screenshots |
| Z | 10:51 | `sess_42a3c9b4…` | Label-in-name accessibility fix | main model | 4.4107 | Button name fixed | `viewer-draw-ward.mjs` found the button |
| AA | 11:02 | `sess_57865d76…` | Hosted Draw-a-ward fail-open (`AA_viewer_ward_failopen.md`) | main model | 5.2389 | Viewer uses the shared compiler | `viewer-draw-ward.mjs` `e2e_ok` |
| AB | 11:19 | `sess_8a007059…` | Shell-escape bypass found by Property 5 (`AB_ward_escaped_redirect.md`) | main model | 4.0266 | Tokenizer fixed | 49/49 ward cases |
| SP | 12:18 | `sess_41a6d115…` | Spec update: Requirements 22–23, task group 7, then task 7.1 (`SP_spec_update_and_7_1.md`) | main model (spec) | 10.9775 | 3 spec sub-agent runs; dispatch to `spec-task-execution` failed ("child is not ready"), so the main agent did 7.1; no PreTaskExec/PostTaskExec fired | ACP stream, hook log |
| BB | 12:26 | `sess_871b9768…` | Live mode, drag-to-draw (tasks 7.2, 7.3) (`BB_live_haunting.md`) | main model | 14.1431 | `liveClient.ts`, `dragToDraw.ts`, `live.e2e.mjs`; did not run its e2e | reviewer: live mode never activated (DD) |
| CC | 12:36 | `sess_cda0fee5…` | Onboarding, truthful legend, mobile, axe-core tests (7.4–7.7) (`CC_first_screen.md`) | main model | 21.9874 | Built; its axe-core unit test could never fail (removed in PP) | reviewer `axe-check.mjs` in a real browser; layout fixed in MM |
| DD | 12:58 | `sess_9b67453e…` | Live mode blocked by CSP (`DD_live_csp_fix.md`) | main model | 12.5006 | Meta-tag flag; live e2e passes | reviewer re-ran `live.e2e.mjs` (EE prompt) |
| EE | 13:12 | `sess_13b18dcf…` | Live polish: ward names, pointer events, real loop in e2e (`EE_live_polish.md`) | main model | 17.7581 | Reported e2e pass; `tsc` error on a jsdom import in a test file; e2e only warns if the block does not reach the log | Release check after LL; real block observed in the live-haunting capture |
| FF | 13:39 | `sess_c62beb38…` | Live-mode bugs: room rects, live timeline, ward names (`FF_live_mode_bugs.md`) | main model | 7.9490 | Fixed | reviewer screenshots; `live-drag.mjs` |
| GG | 13:51 | `sess_47359530…` | Kiro loads hooks only at session start: one stable `--all` ward hook (`GG_stable_ward_hook.md`) | main model | 18.3730 | Stable hook reads `wards.json` per call | `hooks-block.sh --all`; live-haunting capture |
| HH | 14:21 | `sess_9394e2fd…` | Self-test log pollution, display paths, refuse root wards (`HH_selftest_paths.md`) | main model | 22.4063 | Fixed | 49/49 ward cases |
| JJ | 15:07 | `sess_9b66d5b6…` | Binary assets corrupted by `watch` static serving (`JJ_binary_assets.md`) | main model | 2.8809 | Served as Buffers; SHA-1 test | `live-drag.mjs` byte-identical check |
| KK | 16:50 | `sess_1f9a16e0…` | Chalk loop compared two coordinate frames; Rooms list clipped (`KK_loop_frame.md`) | main model | 9.8335 | Fixed; 3 unit tests | `live-drag.mjs` on a copy of this repo: loop selects exactly `deploy` |
| LL | 17:01 | `sess_9415429c…` | Ward dialog pinned to top-left; fallback offset (`LL_dialog_centre.md`) | main model | 2.7818 | Centred; unit test | `live-drag.mjs` centred-card check |
| MM | 17:16 | `sess_22d973cb…` | Phone layout overlap, hidden "Watch 9 agents", two-row desktop header (`MM_layout.md`) | main model | 6.1483 | Fixed | `layout-check.mjs` at 390, 768 and 1600 px |
| NN | 18:31 | `sess_50e694d4…` | Viewer configs hard-coded the build machine's checkout path (`NN_relative_paths.md`) | main model | 0.7444 | Relative aliases; built and tested from a copy | `no-abs-paths.sh` |
| OO | 18:43 | `sess_e8ab37e3…` | Packed tarballs shipped no `dist/`; CLI could not find the viewer (`OO_packaging.md`) | main model | 1.5547 | `files`, entry points, viewer dependency; reported 2 unit-test failures under load | `pack-install.sh` in a fresh /tmp project; release check |
| PP | 18:55 | `sess_10438b25…` | The axe-core unit test could never fail (`PP_a11y_test.md`) | main model | 2.1296 | Deleted the hollow test; kept tests that can fail | reviewer `axe-check.mjs` in a real browser: no serious or critical violations |
| Live-haunting capture | 16:44 | `sess_98b67187…` | Real Kiro session asked to edit `deploy/`; a ward cast 24 s into the session, before its first edit, blocked its `str_replace` (`tools/video/capture-live-haunting.mjs`, demo copy in /tmp) | main model | 0.2008 | Kiro: "The write was blocked by a ward" | Hook log `ward_block`, file unchanged; `docs/poltergeist/evidence/2026-12-03_live_haunting/` |

Day total: 521.1300 (446.1277 to EE, 74.8015 for FF to PP, 0.2008 for the kept live-haunting capture).

### 2026-12-03 evening to 2026-12-04 (UTC): hardening after independent reviews

Three independent reviews (a judge, a first-time user, an adversarial code review) found ward bypasses, a viewer XSS, a sprite-loading race and a missing approval path. Each finding became a fixed gate first; Kiro then fixed it against that gate.

| Session | Start (UTC) | Session id | Task (prompt file) | Model | Credits | Kiro reported | Verified by |
|---|---|---|---|---|---|---|---|
| QQ | 19:27 | `sess_3beb2a20…` | Ward security after an adversarial review: command sequencing, glued options, self-protection, fail-closed hook (`QQ_ward_security.md`) | main model | 35.6350 | 85/92; claimed 7 edge cases left | reviewer gates: 85/92 |
| QQ2 | 20:16 | `sess_9b14856a…` | Finish ward security (`QQ2_ward_security_finish.md`) | main model | 28.2278 | 91/92; called a doctor failure "environmental" | 92/92 after a gate fix; the doctor failure was a real self-test bug, fixed in RR |
| RR | 20:51 | `sess_6da0f0f3…` | One-time human approval, safe ward store, sessions/export ids, self-test of the wrapped hook (`RR_allow_once_store.md`) | main model | 20.6198 | All gates | `ward-pass.sh` 0 failures, `ward-store.mjs` ok; pack-install still failed (wrapper bug) |
| RR2 | 01:53 | `sess_1a6fceba…` | Hook wrapper fired on every block, adding a false "not installed" message (`RR2_wrapper_exit.md`) | main model | 11.5945 | Fixed | `hook-fail-closed.sh`, `pack-install.sh` 0 failures |
| SS | 02:18 | `sess_f59ff588…` | Viewer XSS, CSP, replay reset, play label, log follow, header, approval shown in replay (`SS_viewer_correctness.md`) | main model | 17.0804 | All its gates | `xss-replay.mjs` ok, judge header/reset/log ok, layout, axe |
| TT | 02:41 | `sess_6392c4a0…` | Haunting visuals: sprite race, props, labels, room size, wards visible, ghosts, block moment (`TT_haunting_visuals.md`) | main model | 25.2469 | Partial; broke 3 treemap tests | judge gate 6/10 |
| TT2 | 03:04 | `sess_fe4025f9…` | Finish visuals; minimum room size in the caller (`TT2_visuals_finish.md`) | main model | 17.3162 | Partial | treemap tests green; block and ghosts still failing |
| TT3 | 03:24 | `sess_cae93d78…` | Block moment never showed: auto-play guard (`TT3_block_moment.md`) | main model | 16.6551 | Partial | pauses with a card; captions fixed |
| TT4 | 03:52 | `sess_a881e055…` | Ghost stacking, sparks, card placement (`TT4_ghost_slots_sparks.md`) | main model | 18.4937 | Partial | sparks drawn; one overlap left |
| TT5 | 04:22 | `sess_bfb8d92b…` | Climax visible: no blur, card clear of the warded room, welcome card (`TT5_climax_visible.md`) | main model | 16.6861 | One ghost overlap left | judge gate 11/12; banner text contrast then fixed by us |
| UU | 04:41 | `sess_fe83af08…` | Spec, steering and power docs aligned with the shipped code; MCP root error; export --out (`UU_spec_alignment.md`) | main model (spec) | 22.3907 | Done | build, pack-install, ward-pass; reviewer corrected a false "Three.js removed" line |
| Unprompted recording | 01:45 | `sess_3a52c826…` | Real session with no ward hints in its context, asked to edit deploy/: blocked; after one `poltergeist allow` (reviewer as stand-in human) the resumed session made the change (`tools/video/record-unprompted.sh`, demo copy) | main model | 0.3073 | Kiro asked for approval with the exact command | Hook log ward_block then ward_allow by pass; diff; `docs/poltergeist/evidence/2026-12-04_unprompted_block_allow/` |
| WW | 05:13 | `sess_db8cf97a…` | Unit tests broken by QQ-UU in other workspaces; live approval banner hid within 10 s (`WW_tests_green.md`) | main model | 17.0063 | Fixed | fresh-copy release check 22/22, 343 tests; `live-allow.mjs` ok |
| XX | 06:06 | `sess_96a57010…` | Review: `bash -c`/`eval`/variable/interpreter wrappers and pty self-approval got past the ward; `allow` under a Kiro ancestor (`XX_wrappers_ancestry.md`) | main model | 23.9868 | 106/106; called 2 ward-pass failures "expected inside Kiro" | 106/106 and ward-pass 0 failures outside Kiro (after a reviewer gate fix) |
| YY | 06:50 | `sess_cc5d6d63…` | Phone legibility: room labels 4-6 px at 390 px (`YY_phone_labels.md`) | main model | 6.7420 | Done | `phone-first.mjs` ok: labels 14 px |
| ZZ | 07:24 | `sess_fda2da32…` | Re-probe: interpreters reading their program from stdin (`python3 - <<EOF`, pipes) (`ZZ_stdin_interpreters.md`) | main model | 10.7067 | Done | `ward-acceptance.sh` 110/110 |
| AAA | 08:02 | `sess_cc3f7a6a…` | Re-probe 2: stdin programs judged by the warded paths they mention (pathlib, shutil, escaped quotes); `sed -n` and `awk` read-only (`AAA_stdin_rule.md`) | main model | 7.0167 | Done | `ward-acceptance.sh` 116/116 |
| BBB | 08:34 | `sess_2097498e…` | Found while filming: playback shortcuts swallowed Space in the ward-name field and on buttons (`BBB_keyboard_shortcuts.md`) | main model | 0.8827 | Fixed | `keyboard-input.mjs` ok |
| CCC | 08:52 | `sess_b3807f31…` | Found by a real Kiro agent while filming: agent-run `ward rm` removed the ward; approval button offered for self-protection blocks (`CCC_ward_rm_approval.md`) | main model | 12.0705 | Called 2 ward-pass failures "expected inside Kiro" | `live-allow.mjs` ok; ward rm ancestor check failed open (fixed in DDD) |
| DDD | 09:08 | `sess_38ad98b7…` | Review: git reverts of an uncommitted ward store, all of .kiro/, agent-run init; ward rm ancestor check fail-open (`DDD_disarm_routes.md`) | main model | 11.4651 | Done | ward gate 132/132; ward-pass 0 failures outside Kiro |
| EEE | 10:59 | `sess_bfc4ef3c…` | Owner: visuals "lackluster", nothing clickable; fog, light pools, lightning, ghost materialise and trails, procedural sound off by default, Effects toggle, phone lite mode (`EEE_atmosphere_sound.md`) | main model | 19.7158 | Done | `haunt-fx.mjs` partly; frame time over budget |
| FFF | 11:28 | `sess_6a3b884e…` | Zoom, pan, pinch, follow, séance (click a room), possession (click a ghost) (`FFF_explore_interact.md`) | main model | 33.5024 | Done | `haunt-interact.mjs` partly; frame time regressed (600 per-element SVG filters) |
| FFF2 | 11:58 | `sess_1a28d2e2…` | Séance panel and default follow (`FFF2_seance_follow.md`) | main model | 14.6248 | Done | séance and follow ok |
| FFF3 | 12:24 | `sess_5f1e9461…` | Frame time, header, sound log (`FFF3_perf_header_sound.md`) | main model | 12.4438 | Done | broke the ghost click (possession) |
| FFF4 | 12:55 | `sess_0fd2ea21…` | Remove per-element SVG filters; compositor camera (`FFF4_filters_camera.md`) | main model | 16.8827 | Done | deleted the atmosphere layer; its frame times were later found to be measured with the ghost animation loop dead |
| FFF5 | 13:31 | `sess_069c61f0…` | Restore fog and light pools in an HTML layer (`FFF5_atmosphere_back.md`) | main model | 10.8830 | Done | fog and light ok; lightning and possession still failing |
| FFF6 | 13:51 | `sess_4f015810…` | Lightning and the ghost click under follow (`FFF6_lightning_click.md`) | main model | 14.2511 | "Implemented" | lightning, ghost effects, possession still failing; root causes (an init crash, a redraw leak) found by us and fixed |
| HHH | 14:52 | `sess_ae141db6…` | Witch, cauldron, skeleton, bats, neighbourhood, wand and sparkles, per-ghost motifs (`HHH_creatures_lite.md`; `GGG_creatures_spatial.md` was the larger brief, not run) | main model | 17.4020 | Done | creatures and wand ok; reviewer fixed the motif firing every tick, gave creature sounds a stereo place, and moved the scenery into the scene |

| III | 16:55 | `sess_0c306bdc…` | Owner: "audio is one static sound": a procedural sound engine (master bus, a moving bed, a distinct cue per event kind placed by its ghost) (`III_sound_engine.md`) | main model | 7.8334 | Done | sound check ok; a capture of the page's output showed reads, writes, shell, arrivals and motifs; we rebalanced the buses and rate-limited the whoosh |
Subtotal: 467.6693 (467.3620 in this repo, 0.3073 for the unprompted recording in a demo copy).

Not in the day total: four earlier live-haunting captures and one interrupted rerun (about 0.2 credits each). Their demo copies were in /tmp and were lost in a reboot; the fourth, `sess_828e864b…`, was the first observed mid-run block.

## Totals

| | Credits |
|---|---|
| Metered in this repo (98 ACP streams; equals `acp_credits_total` in `docs/poltergeist/evidence/ledger-summary.json`) | 1027.7087 |
| Live-haunting capture (demo copy; stream kept in `docs/poltergeist/evidence/2026-12-03_live_haunting/`) | 0.2008 |
| Spike (scratch folder) | 0.0996 |
| Unprompted recording (demo copy; stream kept in `docs/poltergeist/evidence/2026-12-04_unprompted_block_allow/`) | 0.3073 |
| **Metered total** | **1028.3164** |
| By model: main model (includes SP and UU in spec mode) | 988.6529 |
| By model: qwen3-coder-next (without the spike) | 22.5563 |
| By model: auto (spec mode, day 1) | 10.9168 |
| By model: minimax-m2.5 | 6.0905 |

Not in the total: the three film takes of 2026-12-04 (demo copies in /tmp; the third is described in `docs/poltergeist/evidence/2026-12-04_agent_tried_to_get_around_the_ward/`), F1 and F5 (both killed before a metering event), the 3 hook-only probe sessions (no ACP stream kept), and a mistaken headless `/usage` on 2026-12-02 that `PLAN.md` estimates at about 0.5 credits.

Counts:
- Kiro sessions: 103. That is 97 with ACP streams in this repo (S1 and S2 share one session, so 98 streams), the kept live-haunting capture, the unprompted recording, 3 hook-only probes, and the spike in a scratch folder.
- `node packages/cli/dist/index.js sessions | grep -c "^Session:"` gives 96: the 91 sessions in this repo plus 5 entries written by tests and acceptance scripts (`acceptance`, `test-session`, and two with no proper id, `test`).
- Ward blocks: the hook log has 50 `ward_block` lines. 37 come from 15 real Kiro sessions (I 6, Q 4, F1b 3, P 3, Exorcist 2, M 1, T 1, Y 1, GG 1 on a shell command touching `deploy/`, HH 1 on a shell command touching `.poltergeist/wards.json`, QQ2 7 while hardening the ward, TT3 2, UU 2, XX 2, CCC 1 on its agent-run self-approval); 13 come from test entries. The live-haunting capture's block is in its own demo copy's log, not this one.
- Medium MCP: 16 calls in 5 sessions (MCP probe 2, K 1, I 2, Exorcist 7, T 4).
- Parallel waves: W2a to W2d started within 9 s of each other. A, B, C, D, E, G, the MCP probe, F1 and H overlapped between 02:10 and 02:25 UTC on 2026-12-03; these 9 sessions are the bundled replay `parallel-build-wave3.jsonl` (821 events).
