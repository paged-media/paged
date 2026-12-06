# ADR 001 — Scripting runtime: Boa, reversing the QuickJS decision

**2026-06-07 · decision record · status: ACCEPTED (records a reversal already
shipped in code).**

**Sources:** `crates/paged-script/Cargo.toml:13` (`boa_engine = "0.21"`,
`default-features = false`); `crates/paged-script/src/lib.rs:30` (comment: *"the
previous rquickjs/QuickJS-in-C path"*); the original scripting-layer design
document, §"Runtime Choice" + §"Why not Boa" (the reversed decision) + its
2026-06-07 Status block; the plugin trust-gate checklist
(`plugin-sdk: docs/reference/trust-gate.md`).

## The decision

**The embedded JS scripting runtime is Boa (`boa_engine`, pure-Rust), reversing
the original scripting-layer design's explicit "QuickJS via `rquickjs`, *not* Boa" choice.**
That document argued Boa was "interesting in two or three years; QuickJS is the
right choice today." Code did the exact opposite, and ships Boa.

## Why (reconstructed rationale)

The original doc never recorded the *why* of the reversal — this is a
**reconstructed rationale**, inferred from the code comment at
`crates/paged-script/src/lib.rs:30` and the toolchain facts, not from a prior written
decision:

- **wasm toolchain simplicity beat raw speed.** Boa compiles to
  `wasm32-unknown-unknown` as a single Rust module with no libc sysroot, no
  wasm-capable clang, and no WASI polyfill. `rquickjs`/QuickJS-in-C required all
  of those — a C cross-compilation lane inside an otherwise pure-Rust engine
  that already targets wasm. Embedding Boa in the editor worker is one more Rust
  crate; embedding QuickJS-in-wasm was a second build system.
- The original scripting-layer design's thesis ("the engine is secondary to the Operation
  unification") held — so trading QuickJS's speed/ES-compliance lead for
  build-graph simplicity was acceptable, because the runtime was never the
  load-bearing decision.

## Consequences

- **No per-plugin isolate primitive.** QuickJS gives a cheap context-per-script
  isolate; stock Boa does not. The plugin-security isolate story that
  the original scripting-layer design (§10/§11) leaned on must be re-derived as a
  **Boa-context-per-plugin or, more likely, worker-per-plugin** boundary. This
  is the open structural gate in the plugin trust-gate checklist
  (`plugin-sdk: docs/reference/trust-gate.md`).
- **Sandbox is a metering ceiling, not a hard isolate.** The realized sandbox is
  the **RuntimeLimits budget surface** (`ScriptBudget { loop_iterations,
  recursion_depth, stack_size, wall_clock_ms }`, `crates/paged-script/src/lib.rs:136`),
  mapping onto Boa's `RuntimeLimits` plus a bridge-level wall-clock deadline
  checked at host-call boundaries. Runaway scripts ARE killed (the runtime-budget
  item the crate's comments call B-09 is RESOLVED).
- **Still not built:** per-context memory cap (stock Boa has none) and true
  preemption of a host-call-free busy loop (needs worker termination). These are
  the budget surface's stated ceilings, tracked in the plugin trust-gate
  checklist.
- The Proxy-based `SetProperty` mechanism (the original scripting-layer design,
  §"Write access") is engine-agnostic JS; it does not depend on the rejected engine.

## Doc follow-up

The original scripting-layer design document carries an in-place Status block
recording this reversal; the QuickJS→Boa noun sweep across the other internal
design documents is the separate doc-maintenance task, not this ADR.

## Amendment — 2026-10-02

Checked against the code at `9f933f1`. The decision stands: `boa_engine` 0.21 is the only
script runtime (`crates/paged-script/Cargo.toml:13`), and the comment cited in **Sources** is
still at `crates/paged-script/src/lib.rs:30`. The second Consequences bullet describes the
budget surface; two parts of it are not described there.

**1. The budget is a wire parameter (protocol 63).** A host sets the ceilings per run in the
`ExecuteScript` message instead of taking the crate's defaults.

- `crates/paged-script/src/lib.rs:150-158` — `ScriptBudget`, the struct the ADR cites at
  `:136`; the defaults are at `:164-178` (10,000,000 loop iterations, recursion depth 512, a
  2,000 ms wall clock).
- `crates/paged-canvas/src/channel.rs:516-538` — `ScriptBudgetWire`: four optional fields;
  `wall_clock_ms` of `0` disables the deadline.
- `crates/paged-canvas/src/channel.rs:1174-1180` — `ExecuteScript { source, budget }`; an
  absent `budget` means the engine defaults.
- `crates/paged-canvas-wasm/src/dispatch.rs:1208-1224` — the dispatcher starts from
  `ScriptBudget::default()`, overrides only the fields the message names, and calls
  `execute_script_with`.
- `crates/paged-canvas/src/channel.rs:495-506` — the reason the comment gives: the command
  line needed a longer wall clock than the editor's REPL and had been calling
  `execute_script_with` directly, "a second door, for a parameter".
- `crates/paged-cli/src/script.rs:90-102` — `paged script` builds its budget from
  `--timeout` and `--max-loop-iterations` and sends it in the message.

**2. Exhaustion is a typed outcome.** A script stopped by a budget is reported with the budget
that stopped it, separately from an ordinary script error.

- `crates/paged-script/src/lib.rs:77-94` — `ScriptBudgetKind { Iterations, Recursion,
  StackSize, WallClock }`.
- `crates/paged-script/src/lib.rs:192-202` — `ScriptResult.budget_kind`, set together with
  `error` when the abort was a budget; `:412-434` recovers the kind from Boa's message text
  and the crate's own wall-clock sentinel (`:241`).
- `crates/paged-canvas/src/channel.rs:1313-1325`, `:1855-1860` — the wire mirror of the enum
  and the optional `budget_kind` field on the `ScriptResult` reply;
  `crates/paged-canvas-wasm/src/dispatch.rs:53-64` maps one onto the other.

The preemption limit in the third Consequences bullet still holds: the wall clock is checked
only at the entry of a host function, so a loop that makes no host call is bounded by
`loop_iterations` alone (`crates/paged-script/src/lib.rs:123-148`, `:249-263`).

## Amendment — 2026-12-06

The decision stands; Boa 0.22 is still the only runtime. Two things changed, recorded in full in
[ADR 1319](1319-scripts-share-one-sandbox-and-reach-documents-through-a-generic-host.md) for
[PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md), whose ExtendScript
scripts need both.

**1. Annex B is on.** `boa_engine` is built with `features = ["annex-b"]` in
`crates/paged-action/Cargo.toml:24` (the sandbox every context is built in) and
`crates/paged-script/Cargo.toml:15`, still with `default-features = false`. The web-legacy
built-ins (`substr`, `escape`, `unescape`, `trimLeft`, `getYear`, …) and syntax (block-level
function declarations hoisted to the function, `if (x) function f() {}`, HTML-like comments) now
run in every context. No existing test of either crate changed;
`crates/paged-action/tests/it.rs` (`the_sandbox_speaks_annex_b`) and
`crates/paged-script/tests/it/set_planner.rs` (`scripts_speak_annex_b`) hold it.

**2. A busy loop can be stopped on the wall clock.** `paged_action::js::run_sliced`
(`crates/paged-action/src/js.rs:248`) evaluates in slices of Boa's instruction budget (`SLICE`,
`:198`) and, given a `Deadline` (`:211`) with the host's clock, stops at the first slice
boundary past it, whether or not the script calls the host. The third Consequences bullet's
ceiling ("true preemption of a host-call-free busy loop") no longer binds a runtime that
evaluates through `run_sliced`, as the InDesign scripting adapter does. `paged-script`'s own run
still evaluates with `Script::evaluate` and the host-call deadline described above.
