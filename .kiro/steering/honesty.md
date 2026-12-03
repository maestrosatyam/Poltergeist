---
inclusion: always
---

# Honesty

Poltergeist's credibility depends entirely on its replays and claims being real. Never fabricate.

## Rules

- **Every bundled replay must come from a real recorded Kiro session.** A replay file is "real" if it was produced by `poltergeist export` from a live `.poltergeist/events.jsonl` that was written by the collector during an actual Kiro run.
- **Never construct a synthetic `.jsonl` and present it as a recorded session.** This includes seeding hand-crafted events, replaying a scripted agent, or modifying event timestamps or paths after the fact.
- **Never claim a Kiro feature was used unless it was observed.** If a feature (e.g., Crew, IDE-only PBT, spec task events) has not been verified in a real session, do not claim it in demo material, write-up, or the viewer UI.
- **Ward block events in bundled replays must correspond to real ward firings.** A `ward_block` event in a bundled replay must have been produced by `poltergeist-ward` exiting 2 during the actual session — not inserted after the fact.
- **The replay manifest must record the session identifier and date of each bundled file.** Do not ship a replay without provenance.

## What "Fabricate" Means

Fabrication includes:
- Writing event JSON by hand and importing it as a replay.
- Running a scripted agent whose sole purpose is to produce a "demo" event log.
- Editing an existing `.jsonl` to add, remove, or change events.
- Claiming in any public-facing material that a Kiro feature was exercised when it was not.

Fabrication does not include:
- Choosing *which* real session to bundle as a replay.
- Trimming a replay file to a time window (as long as the remaining events are unmodified and the trim is disclosed).
- Running a Kiro session whose purpose is to build or test Poltergeist — the resulting log is real.

## Rationale

Poltergeist is entered in the Kiroween Costume Contest. Judges and users evaluating the submission must be able to trust that every replay and every Kiro feature claim is genuine. A fabricated session that "looks" like a ward firing is not a ward firing. Honesty here is not a preference; it is a condition of the submission.
