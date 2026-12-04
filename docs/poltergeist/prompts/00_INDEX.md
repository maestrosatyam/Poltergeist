# Kiro session prompts (index)

Every headless Kiro session that built Poltergeist was started by we with a narrow prompt. Files in this folder hold the exact prompt text, except where marked "reconstructed": those were passed inline on the command line and are copied here from our transcript (wording identical apart from shell quoting).

| Session | Date (IST) | Prompt | Model |
|---|---|---|---|
| Spike (hooks) | 12-02 | evidence/2026-12-02_hook_spike/README.md (7-step task) | qwen3-coder-next |
| Spec: requirements + steering | 12-02 | KIRO_SPEC_PROMPT.md (+ "write ONLY requirements" preface) | auto, --mode spec |
| Spec: fixes + design + tasks | 12-02 | DEC02_inline_prompts.md §2 (reconstructed) | auto, --mode spec |
| Wave 1 schema | 12-02 | DEC02_inline_prompts.md §3 (reconstructed) | minimax-m2.5 |
| Schema fix | 12-02 | DEC02_inline_prompts.md §4 (reconstructed) | qwen3-coder-next |
| Wave 2 (collector, ward, compiler, reducer; parallel) | 12-02 | DEC02_inline_prompts.md §5 (reconstructed) | qwen3-coder-next |
| A fixups, B CLI, C Medium MCP | 12-03 | A_B_C_inline_prompts.md (reconstructed) | main model |
| D viewer wave 4 | 12-03 | D_viewer_wave4.md | main model |
| E power + exorcist | 12-03 | E_power_exorcist_wave5.md | main model |
| G CLI watch/run | 12-03 | G_cli_watch_run.md | main model |
| F1 / F1b viewer rework | 12-03 | F1_viewer_rework.md, F1b_viewer_rework_continue.md | main model |
| H / H2 ward hardening | 12-03 | H_ward_hardening.md, H2_ward_finish.md | main model |
| I deploy + build hooks (ward demo) | 12-03 | I_deploy_task62.md | main model (via `poltergeist run`) |
| J / J2 CLI + MCP hardening | 12-03 | J_cli_mcp_hardening.md, J2_tailer_exactly_once.md | main model |
| K fail-open fix | 12-03 | K_failopen_compiler_mcp.md | main model |
| L init self-test + doctor | 12-03 | L_cli_init_selftest.md | main model |
| M ward events in replays | 12-03 | M_ward_events_in_replays.md | main model |
| N multi-session export | 12-03 | N_multisession_export.md | main model |
| O polish ward + MCP | 12-03 | O_polish_ward_mcp.md | main model |
| P root scripts + README | 12-03 | P_root_scripts_readme.md | main model |
| Q, R CLI fixes | 12-03 | Q_cli_gitignore_manifest.md, R_cli_manifest_fixes.md | main model |
| F3–F7 viewer passes | 12-03 | F3_…, F4_…, F5_…, F6_…, F2_…, F7_… | main model |
| S1 ward precision + real tests | 12-03 | S1_ward_cli_honesty.md | main model |
| T demo session (ward on deploy/) | 12-03 | T_demo_session.md | main model |
| U isometric view spike | 12-03 | U_iso_view_spike.md | main model |
| V, W treemap + sprites (W against our gate) | 12-03 | V_treemap_iso_sprites.md, W_treemap_gate_sprites.md | main model |
| X, Y iso art and polish | 12-03 | X_iso_art_pass.md, Y_iso_polish.md | main model |
| Z accessible names | 12-03 | Z_label_in_name.md | main model |
| AA hosted Draw-a-ward fail-open | 12-03 | AA_viewer_ward_failopen.md | main model |
| AB escaped-redirect bypass | 12-03 | AB_ward_escaped_redirect.md | main model |
| SP spec update (Req 22–23, group 7) + task 7.1 | 12-03 | SP_spec_update_and_7_1.md | main model (spec mode) |
| BB live haunting, drag-to-draw | 12-03 | BB_live_haunting.md | main model |
| CC first screen, legend, mobile, axe | 12-03 | CC_first_screen.md | main model |
| DD live mode CSP | 12-03 | DD_live_csp_fix.md | main model |
| EE live polish | 12-03 | EE_live_polish.md | main model |
| FF live-mode bugs | 12-03 | FF_live_mode_bugs.md | main model |
| GG stable ward hook (`--all`) | 12-03 | GG_stable_ward_hook.md | main model |
| HH self-test pollution, display paths | 12-03 | HH_selftest_paths.md | main model |
| JJ binary-safe static serving | 12-03 | JJ_binary_assets.md (its byte counts are swapped: 13,951 is the real PNG, 24,630 the corrupted one) | main model |
| Live-haunting captures (real Kiro sessions the ward blocked mid-run) | 12-03 | prompt inside `tools/video/capture-live-haunting.mjs`; evidence in `docs/poltergeist/evidence/2026-12-03_live_haunting/` | main model (via `poltergeist run`) |
| KK chalk-loop coordinate frame, Rooms list | 12-03 | KK_loop_frame.md | main model |
| LL ward dialog centring | 12-03 | LL_dialog_centre.md | main model |
| MM phone/desktop layout | 12-03 | MM_layout.md | main model |
| NN relative config paths | 12-03 | NN_relative_paths.md | main model |
| OO packaging (tarballs, viewer dependency) | 12-03 | OO_packaging.md | main model |
| PP hollow a11y test removed | 12-03 | PP_a11y_test.md | main model |
| QQ, QQ2 ward security after an adversarial review (92-case gate) | 12-03/04 | QQ_ward_security.md, QQ2_ward_security_finish.md | main model |
| RR, RR2 one-time human approval, safe ward store, hook exit-code wrapper | 12-03/04 | RR_allow_once_store.md, RR2_wrapper_exit.md | main model |
| Unprompted recording: blocked, approved once, resumed (new default replay) | 12-04 | prompts inside `tools/video/record-unprompted.sh` (no ward hints); evidence `docs/poltergeist/evidence/2026-12-04_unprompted_block_allow/` | main model (via `poltergeist run`) |
| SS viewer correctness, XSS, CSP, approval in the replay | 12-04 | SS_viewer_correctness.md | main model |
| TT-TT5 haunting visuals and the block-moment climax | 12-04 | TT_haunting_visuals.md, TT2_visuals_finish.md, TT3_block_moment.md, TT4_ghost_slots_sparks.md, TT5_climax_visible.md | main model |
| UU spec, steering and power docs aligned with the shipped code | 12-04 | UU_spec_alignment.md | main model (spec mode) |
| WW whole test suite green; live approval banner stays until used | 12-04 | WW_tests_green.md | main model |
| XX wrappers, variables and pty self-approval (review) | 12-04 | XX_wrappers_ancestry.md | main model |
| YY phone legibility | 12-04 | YY_phone_labels.md | main model |
| ZZ interpreters reading their program from stdin (re-probe) | 12-04 | ZZ_stdin_interpreters.md | main model |
| AAA stdin programs judged by the paths they mention; sed -n / awk read-only (re-probe 2) | 12-04 | AAA_stdin_rule.md | main model |
| Film takes (real sessions in demo copies; take 3: the agent tried seven routes around the ward) | 12-04 | prompts inside `tools/video/film-live.mjs` | main model (via `poltergeist run`) |
| BBB keyboard shortcuts stealing keys | 12-04 | BBB_keyboard_shortcuts.md | main model |
| CCC agent-run ward rm; approval for self-protection blocks | 12-04 | CCC_ward_rm_approval.md | main model |
| DDD git reverts, all of .kiro/, agent-run init, ward rm fail-open | 12-04 | DDD_disarm_routes.md | main model |
| EEE haunted atmosphere, procedural sound (off by default), Effects toggle, phone lite | 12-04 | EEE_atmosphere_sound.md | main model |
| FFF-FFF6 zoom, pan, follow, séance, possession; frame time; atmosphere back; lightning and the click under follow | 12-04 | FFF_explore_interact.md, FFF2_seance_follow.md, FFF3_perf_header_sound.md, FFF4_filters_camera.md, FFF5_atmosphere_back.md, FFF6_lightning_click.md | main model |
| HHH witch, cauldron, skeleton, bats, neighbourhood, wand, motifs (GGG_creatures_spatial.md: larger brief, not run) | 12-04 | HHH_creatures_lite.md | main model |
| III procedural sound engine: moving bed, a cue per event kind, placed by its ghost | 12-04 | III_sound_engine.md | main model |
| Probes (MCP use, vision, hook firing, Exorcist, self-kill guard) | 12-03 | inline one-liners; see evidence/ | various |

Credits per session: first line of `.poltergeist/runs/<name>.log` and the `metadata` events of each ACP stream in `.poltergeist/acp/` (git-ignored; summarised in docs/poltergeist/release/KIRO_USAGE.md).
