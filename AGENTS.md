# AGENTS.md — Poltergeist

Rules for any agent working in this repo.

- Product code is built with Kiro from the spec in `.kiro/specs/`. `tools/` holds tooling and acceptance gates.
- Never fabricate Kiro usage, test results, devices, sessions or replays. Every bundled replay must come from a real recorded Kiro session.
- Credits: started on the Kiro Free plan (about 39 credits left on 2026-12-02), then Kiroween bonus credits. Run headless sessions through `tools/kiro-run.sh` so each run's credits are recorded; the ledger is `docs/poltergeist/release/KIRO_USAGE.md`.
- Store paths and tool names, never file contents or secrets, in event logs.
- Never add `.kiro/` or its subfolders to `.gitignore`.
- No accounts, server storage or uploads. No LLM calls inside the product.
- The previous HearthCue attempt is archived at tag `archive/hearthcue`; do not reuse its code.
