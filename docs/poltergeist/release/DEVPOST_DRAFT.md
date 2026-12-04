# Poltergeist: Devpost text (Kiroween 2026, Costume Contest)

Paste-ready sections for the Devpost form. Numbers come from `docs/poltergeist/release/KIRO_USAGE.md` and `docs/poltergeist/evidence/ledger-summary.json` (2026-12-04).

**Tagline:** See where your AI agents went. Ward them off.

**Try it:** https://poltergeist-kiroween26.web.app (replays in the browser; no install, no login) · Video: VIDEO_URL · Code: https://github.com/maestrosatyam/Devpost-Kiroween-2026 (MIT)

## Inspiration

A lead runs three Kiro agents overnight in a monorepo that has `infra/` and `deploy/` folders nobody should touch unattended. In the morning there is a diff and a long chat log. Which agent went where? What did one try to change and get stopped from changing? Did anything wander into `deploy/`? You can't see it.

We built Poltergeist with dozens of headless Kiro sessions running in parallel and had exactly this problem. A haunted house is the right picture: agents are unseen presences moving through your rooms, and a salt circle is the oldest picture there is for "do not cross".

## What it does

- **Watch.** Every tool call a Kiro agent makes, captured by Kiro's own hooks, becomes a ghost moving through a haunted mansion: each top-level folder is a room, each Kiro session a ghost with its own colour and a caption saying what it is doing; files it wrote are left behind in their rooms. Live next to a running session, or as a replay afterwards.
- **Ward.** Drag a chalk loop around a room. Poltergeist compiles it into a real Kiro `PreToolUse` hook, tests that it blocks, and saves it. The agent's next write there is stopped before the file changes, and the agent is told why. It works on an agent that is already running.
- **Ask, approve once.** The block message tells the agent how to ask: "they can run: npx poltergeist allow deploy/deploy_firebase.py". You approve that one write (CLI, or a button in the live viewer); the agent retries and succeeds; the ward stays up. The agent can't approve itself through its tools or common shell tricks (tested); it's a guardrail, not a sandbox.
- **Explore it.** The mouse wheel or a pinch zooms toward the cursor, dragging or two-finger scroll moves the house, double-click flies into a room; the camera follows the active ghost until you take over, and a labelled Follow toggle brings it back. Click a room for a séance (who was here, what they read, wrote and were stopped from writing); click a ghost to possess and follow it. A block brings lightning (within photosensitivity limits) and a rattle from the skeleton; bats, a witch, a bubbling cauldron and the skeleton react when clicked, and the neighbours' windows flicker. Sound is off until you turn it on; everything is generated in the browser (no samples): a slowly changing ambient bed and a short cue per kind of agent action (arrive, read, write, shell, block, approval), placed left or right by where the ghost is. The haunting is decoration: an Effects button turns it off, and phones and reduced-motion get a calm version.
- **Hosted vs local.** The hosted site (https://poltergeist-kiroween26.web.app) is static: it plays recorded replays and generates ward files, but it has no live mode and no approve button, because there is no server. The live haunting in the film (a running Kiro agent, drawing a ward that blocks it, approving one write) runs locally with `poltergeist watch`.
- **Replay and ask the house.** Export any session as a replay; the hosted site plays real sessions from our build. An MCP server ("Medium") answers "who touched this file?" and "which wards exist?", and a custom agent ("Exorcist") reviews a session's blocks and proposes reverts.

The costume does the job: room = folder, ghost = agent, coffin or gravestone = a file it wrote, salt circle = a real hook, sparks = that hook blocking a real tool call.

**The default replay** is a real Kiro CLI session whose context never mentioned wards or Poltergeist. Asked to change a print in our deploy script, it was blocked, explained why, and gave the approval command itself; after one `allow`, the resumed session made the change. Evidence: `docs/poltergeist/evidence/2026-12-04_unprompted_block_allow/`.

## How we built it

TypeScript monorepo (Node 22): seven packages (schema, collector, ward, compiler, reducer, CLI, MCP server) and a Vite viewer that draws an isometric SVG mansion with Kenney's CC0 graveyard art. Built with Kiro CLI across 103 headless sessions (1,028 metered credits); several ran in parallel, and the hooks it was building recorded the whole build. Most of the product code was written by Kiro CLI; some fixes and the camera and controls rewrite were made outside Kiro sessions and are listed in `docs/poltergeist/evidence/edits_outside_kiro.md`.

| Kiro feature | Used? | How |
|---|---|---|
| Kiro CLI (headless, V3) | Yes | Sessions run through `tools/kiro-run.sh`, several in parallel |
| Kiro IDE / Web / Crew | No | Everything ran in the CLI |
| Spec-driven development | Yes | Requirements, design and tasks written and extended in CLI spec mode (`.kiro/specs/poltergeist/`) |
| Steering | Yes | Event contract, privacy, honesty, visual language, conventions, thermal limits (`.kiro/steering/`) |
| Agent hooks | Yes | The product is built on them; they also recorded this build (16,347 events), and a ward plus a guard hook protected it while Kiro worked |
| MCP | Yes | Medium server, registered for the workspace; Kiro called it in real sessions |
| Custom agent | Yes | Exorcist (`.kiro/agents/exorcist.json`) |
| Powers | Yes | `power/`: Medium + steering + an init skill |
| Property-based testing | Yes, with fast-check | Ward matching, compiler, reducer, normaliser and layout properties under vitest; not Kiro IDE's PBT feature, which we did not use |

Every session, its prompt and its credits are listed in the repo (`docs/poltergeist/release/KIRO_USAGE.md`).

**How we kept it honest.** Kiro's reports were claims until a gate it could not edit agreed. `tools/acceptance/release-check.sh` copies the repo to a fresh folder and runs 24 checks: the unit and property tests, 132 adversarial ward cases (command chains, pipes, redirects, `bash -c` and interpreter wrappers, attempts to disarm the ward or approve itself), install from packed tarballs into a fresh project, a crafted replay that tries to inject script, axe-core accessibility in a real browser, layout at phone to desktop sizes, and a "what a judge sees" check of the art and the block moment.

## Challenges

- Kiro loads hook files only when a session starts, so a ward drawn mid-run needed one stable hook that reads the ward list on every call.
- A guardrail must hold against the agent it guards. Independent reviews found shell routes around the first ward (`ls; rm -rf infra`, `bash -c`, heredoc interpreters) and ways to disarm it; each became a gate case, and Kiro fixed them. Then a real Kiro agent that had read our docs tried seven routes around a ward. Six held; the seventh (`ward rm`) worked, so we turned it into a test and closed it. A later review found more routes (git checkout/restore, .kiro/settings and agents), also closed with tests. It is a guardrail, not a sandbox (evidence: `docs/poltergeist/evidence/2026-12-04_agent_tried_to_get_around_the_ward/`).
- Hook payloads don't say which sub-agent made a call; Kiro's ACP output stream does, so the reducer joins the two.
- The laptop powers off near 95 °C, so every build, test and Kiro session ran one at a time on two cores.

## Accomplishments we're proud of

- A real, unprompted Kiro session asked for approval in exactly the way the ward suggested, and finished the job after one human approval.
- A ward drawn 24 seconds into a running Kiro session stopped its edit, with the file unchanged.
- Every bundled replay is a real Kiro session from building this app, including nine agents at once.

## What we learned

- Test a guardrail from the outside, the way the host runs it.
- Give a blocked agent a way to ask; otherwise a guardrail is just a wall.
- Hooks enforce; the ACP stream attributes. You need both.

## What's next

Publish to npm, test in the Kiro IDE, emit Kiro `permissions.yaml` rules alongside wards for fixed policies, and a faster hook path than one Node process per call.

## Built with

Kiro CLI, TypeScript, Node.js, Vite, SVG, Three.js, vitest, fast-check, Playwright, axe-core, Model Context Protocol SDK, zod, ws, Kenney Graveyard Kit (CC0), Firebase Hosting.
