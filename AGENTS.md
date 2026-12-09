# AGENTS.md

Read [CLAUDE.md](CLAUDE.md) for package overview, commands, architecture, and conventions.

## Change discipline and pre-handoff review

- **Small, isolated PRs.** Keep agent PRs to small vertical slices (~500–1,500 lines) rather than one multi-thousand-line drop. Ship refactors or fixes to shared production code in standalone PRs — never mix shared-code changes into a new subsystem PR. Fix review blockers as one focused commit per issue with a failing-first test, not one bulk sweep across dozens of files.
- **State and seam contract before coding.** Before writing or revising stateful workflows, analyzers/fetchers, or cross-module boundaries, write a compact transition table in the plan or PR description covering `(current state, incoming event, coverage/freshness, revision match) → next state + side effects`, identity keys, and concurrency behavior.
- **Production-shaped, non-hollow tests.** Keep tests minimal and focused on concrete wrong-data risks, but ban toy-only fixtures:
  - Test stateful flows across multiple steps/runs (initial failure → work → re-run → unrelated sibling change → recovery/restart).
  - Test parsers, redactors, and payload/prompt budgets against realistic repo-shaped inputs (real HTML/JSON-LD pages, normal English prose, JSON/JSONL, and over-limit inputs), not single-line synthetic strings.
  - Every security, SSRF, scope, or guard refusal test must assert the exact error/refusal code and include a control case proving the same input succeeds when allowed (a test that still passes when the guard is deleted is invalid).
- **Separate builder from breaker before handoff.** Before marking a PR ready or reporting fixes complete, run an independent fresh-context adversarial review (no shared builder context) that checks: (a) existing callers of every modified shared file, (b) multi-step and concurrent state transitions, (c) regexes and redactors against normal prose and JSON, and (d) whether each new test actually fails if its guard is broken.
