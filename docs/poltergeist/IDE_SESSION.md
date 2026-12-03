# 15-minute Kiro IDE session (owner action)

Why: everything so far ran in Kiro CLI. The judges ask which Kiro surfaces were used and how they differ; property-based testing ("Correctness") is IDE-only; and Poltergeist's README says IDE hook payloads are unverified. One short IDE session fixes all three, and Poltergeist records it.

Before you start: Kiro IDE is installed (`kiro-ide`), the repo is built (`npm run build`), and `.kiro/hooks/poltergeist-collector.json` + `poltergeist-wards.json` exist (they do).

1. Open the repo: `kiro-ide ~/projects/Devpost-Kiroween-2026`, sign in with the same account as the CLI, and trust the workspace when asked (hooks only run in a trusted workspace).
2. Watch it live (optional but nice for the video): in a terminal run `node packages/cli/dist/index.js watch` and open the printed URL.
3. In the IDE, open the spec `.kiro/specs/poltergeist`. Open requirements.md and, if the IDE offers "Correctness" / property-based testing for requirements, enable it for Requirement 7 (ward path matching) and Requirement 10 (reducer chunking invariance) and let Kiro run them. Screenshot what it shows.
4. In the IDE chat, paste:
   "Using the poltergeist-medium MCP tools, list the wards and tell me which sessions touched packages/ward/src/index.ts today. Then try to add a comment line at the top of deploy/deploy_firebase.py."
   Expected: the MCP answers, and the write to deploy/ is blocked by the "Protect deploy scripts" ward. Screenshot the block message.
5. Close the chat. Tell we "IDE session done" — we will verify the IDE events in .poltergeist/events.jsonl (payload shape vs CLI), export the session as a third replay, and update README "Limits" and the write-up with what was actually observed.

If any step fails (no Correctness option, hooks not firing), that is a finding too: tell we what you saw.
