# 2026-12-02 inline prompts — reconstructed from the build transcript

## 1. Spec: requirements + steering (auto, --mode spec)
Preface, followed by the body of KIRO_SPEC_PROMPT.md:
> Create a Feature spec named 'poltergeist' for the product described below. In this run write ONLY the requirements document (.kiro/specs/poltergeist/requirements.md) in your normal spec format with numbered requirements and acceptance criteria; mark the requirements tagged [PBT] as correctness properties. Do not write design, tasks or code yet. Also create the five steering files listed under 'Steering files to create' in .kiro/steering/. Fixture source for later: docs/poltergeist/evidence/2026-12-02_hook_spike/.

## 2. Spec: requirement fixes + design + tasks (auto, --mode spec, resumed session)
> Review feedback on requirements.md. First apply these fixes to requirements.md, then write design.md, then tasks.md for the poltergeist spec.
> Requirement fixes: (1) Req 7.1 contradicts 7.2 — segment equality after normalisation, paths escaping the repo never inside a ward. (2) Req 10.3 untestable — define step/reduceFrom/reduce; property: reduceFrom(reduceFrom(init, e[0..k]), e[k..]) equals reduceFrom(init, e); order by (ts, seq). (3) Add a seq field and single O_APPEND writes under 4 KiB. (4) Duplicates: ACP events go to .poltergeist/acp/<session>.jsonl; a pure merge() enriches hook events; property: no two events for one tool call. (5) Move sub-agent bracketing into a pure attribute() pass. (6) Collector latency: measure p95 over 100 invocations, do not assert 50 ms. (7) Replace the trivial compiler property with a round-trip property. (8) Add Requirement 21 "Draw a ward" (live POST vs hosted download, ghost-voice copy). (9) One scene; rooms are regions of the floor plan.
> Then design.md (interfaces with TypeScript signatures, file formats, attribute/merge/reduce pipeline, viewer scene graph with a primitive fallback, watch server API, power layout, exorcist agent, testing strategy with each correctness property and its generator, build-time hooks) and tasks.md (waves of tasks touching disjoint packages, each naming files, requirements and an exact done check; budget is tight; dependencies limited to three, vite, vitest, fast-check, ws, @modelcontextprotocol/sdk).

## 3. Wave 1 schema (minimax-m2.5)
> Implement task 1 (sub-tasks 1.1 to 1.5) of the spec in .kiro/specs/poltergeist/tasks.md, following design.md and requirements.md in the same folder and the steering files. Work directly; do not delegate to sub-agents. Install dependencies with npm (versions: typescript 5.x, vitest 2.x, fast-check 3.x). Run the checkpoint test command and fix failures until it passes. When done, mark 1.1-1.5 as [x] in tasks.md. Do not start task 2.

## 4. Schema fix (qwen3-coder-next)
> Fix two bugs in packages/schema/src/index.ts found in review. Bug 1: paths must be repo-relative POSIX (Requirement 1.5) … Bug 2: seq = ts*10000 exceeds Number.MAX_SAFE_INTEGER … change to seq = ts*1000 + (lineCounter % 1000) and update the spec text … Also add '@types/node' (22.x) to root devDependencies, run npm install, and make 'npx tsc --noEmit -p packages/schema' pass. Add unit tests for both bugs.

## 5. Wave 2 — four parallel sessions (qwen3-coder-next)
Shared rules: work directly with no sub-agents; touch only the named files; do not edit tasks.md; do not run npm install; read only the named task section and matching design section.
- Collector: tasks 2.1–2.2, plus schema cwd fix (default cwd to the event's own cwd; resolve relative paths before relativising), append to <workspace root>/.poltergeist/events.jsonl, never exit non-zero, measure p95 latency into LATENCY.md.
- Ward: tasks 2.3–2.4; ward ids ^[a-z0-9-]{1,40}$; segment-equality matching (infra/ ≠ infra2/; ".." escaping never matches); block = exit 2 with a one-line reason.
- Compiler: tasks 2.5–2.6; command contains only the fixed invocation plus a validated ward id; "version":"v1", PreToolUse, matcher ^(fs_write|fs_append|str_replace|delete_file|execute_bash)$.
- Reducer: tasks 2.7–2.8 (step, reduceFrom, reduce, merge; chunking-invariance and no-duplicate properties). This run stopped with UsageLimitReachedError (Kiro Free plan) and was finished by session A on 12-03.
