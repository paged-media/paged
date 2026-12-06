# ADR 1319 — Scripts share one sandbox and reach documents through a generic host

- **Status:** Accepted 2026-12-06.
- **Scope:** `paged-action` (`js.rs`: `run_sliced`, `Deadline`, `Stopped`, `OVER_TIME`; Boa's
  Annex B), `paged-script` (Annex B; `plan.rs`, the set planner at the value level; `format_error`
  and `classify_budget_message` made public), the new crate `paged-host-api` (the `DocumentHost`
  trait). First consumer: the InDesign Server compatibility adapter `paged-compat-ids-dom`
  ([PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md),
  [ADR 1320](1320-the-indesign-object-model-is-described-generated-and-measured.md)). Amends
  [ADR 001](001-boa-over-quickjs.md) (dated amendment of 2026-12-06).

## Context

PM-0022 brings a second script runtime into the engine: ExtendScript and UXP scripts written for
InDesign Server. It needed three things paged had only inside `paged-script`, plus one it did not
have at all.

- **A sandbox.** `paged-action` already owns the one Boa context of the engine (core ADR 1015,
  ADR 1059: built-ins only, a loop and recursion budget, a fixed clock where Boa's own one panics)
  and a sliced evaluation that holds the whole run to its work budget. Its wall clock did not
  exist: `paged-script` checks its deadline only when a script calls a host function, so a busy
  loop that never calls one ran until the loop budget stopped it (ADR 001's stated ceiling).
- **The legacy language.** ExtendScript code relies on Annex B of ECMAScript: `substr`,
  `escape`/`unescape`, function declarations in blocks hoisted to the function, `if (x) function
  f() {}`. The workspace built Boa with `default-features = false`, which leaves Annex B out.
- **Writes.** `paged.set` plans its one mutation (`SetElementProperty`, `SetGroupTransform` or
  `Set`) from a JavaScript value, inside private functions that read the value through Boa. A
  second runtime would have had to copy them, and two copies drift (ADR 132's history is that of
  two lists agreeing by hand).
- **Documents.** Nothing in the engine opens, saves, exports and closes documents for a script:
  the editor's worker holds one model, the command line drives the worker. A server holds several
  documents for a session that outlives each script.

## Decision

**1. One sandbox, with a preemptive wall clock.** Every JavaScript runtime builds its context with
`paged_action::js::sandbox_context` and evaluates with `run_sliced(ctx, source, path, budget,
deadline)`. The run proceeds in slices of Boa's instruction budget (`SLICE` cost units); between
two slices it counts the whole run's work against `budget.loop_iterations` and, with a
`Deadline { clock, at_ms }`, reads the host's clock and stops at the first boundary past it. So a
busy loop with no host call is stopped by the wall clock too (`Stopped::OverTime`), within one
slice of the deadline. The clock is the host's (`DocumentHost::now_ms`), so the crate reads no
`std::time` and stays wasm-clean. What still runs to its end inside one instruction is a callback a
built-in calls (`sort`'s comparator; Boa's per-frame limits bound it) and a host function (the host
bounds it). `eval_within_budget` is `run_sliced` without a deadline, unchanged for its callers.
`run_sliced` takes the script's path, so positions and stack lines name the file.

**2. Annex B is on.** `boa_engine` is built with `features = ["annex-b"]` in `paged-action` (the
sandbox) and `paged-script`; Cargo unifies the feature, so every context of the engine speaks the
same language whichever crate a build starts from. It adds the web-legacy built-ins
(`String.prototype.substr`, `trimLeft`/`trimRight`, the HTML methods, `escape`, `unescape`,
`Date.prototype.getYear`, `RegExp.prototype.compile`) and syntax (block-level function
declarations hoisted per B.3.3, `if (x) function f() {}`, HTML-like comments, legacy octal
literals in sloppy code).

**3. The set planner works on values.** `paged_script::plan` plans the one mutation of a write:

- `set(model, &Address, path, serde_json::Value) -> Result<Mutation, SetRefusal>`: an address that
  names an element without the document (`Address::to_element_id`: a page item, a story range)
  writes an element property path through `SetElementProperty`, `groupTransform` on a group
  through `SetGroupTransform`, any other path through `Set`; every other address through `Set`.
- `set_value` takes a `SetValue` (`Json`, `NonFinite(f64)` for a number JSON cannot hold, `Absent`
  for `undefined`, a symbol, a bigint or a value too large to convert); `virtual_set` plans a
  `Set`; `value_to_wire` reads a value against an element path's schema.
- `SetRefusal::{Unresolved, Value(reason)}` is public, the reason naming the accepted values
  (ADR 1315).

`paged.set` (and the core half of an object `paged.batch`, and `paged.setStyleProperty`'s value)
converts the JavaScript value once (`NaN` and `±Infinity` stay numbers, everything else crosses as
its JSON through `value_to_json`) and plans through the same functions. The private converters it
had are gone.

**4. Errors are formatted once.** `paged_script::format_error` (an error as one line, a tripped
budget as `runtime budget exceeded: RuntimeLimit: …`) and `classify_budget_message` are public;
a second runtime reports Boa's errors and budget aborts through them.

**5. A generic document host.** `paged-host-api` defines `DocumentHost`, in paged's vocabulary,
for every surface that runs scripts or jobs: paged's own scripts (`paged.*`), the command line and
the MCP server will open, save and export through it; adapters (`paged-compat-*`) build on it and
map another product's names onto it.

```rust
pub trait DocumentHost {
    fn documents(&self) -> Vec<DocHandle>;
    fn open(&mut self, path: &VPath, options: &OpenOptions) -> Result<DocHandle, HostError>;
    fn create(&mut self, spec: &NewDocument) -> Result<DocHandle, HostError>;
    fn model(&mut self, doc: DocHandle) -> Result<&mut CanvasModel, HostError>;
    fn info(&self, doc: DocHandle) -> Result<DocumentInfo, HostError>;
    fn save(&mut self, doc: DocHandle, to: Option<&VPath>, copy: bool) -> Result<VPath, HostError>;
    fn close(&mut self, doc: DocHandle, choice: SaveChoice) -> Result<(), HostError>;
    fn export(&mut self, doc: DocHandle, request: &ExportRequest) -> Result<ExportReport, HostError>;
    fn asset(&mut self, path: &VPath) -> Result<Vec<u8>, HostError>;
    fn export_profiles(&self, kind: ProfileKind) -> Vec<ExportProfile>;
    fn fonts(&self) -> Vec<FontInfo>;
    fn fs(&mut self) -> &mut dyn SandboxFs;
    fn console(&mut self, channel: ConsoleChannel, line: &str);
    fn state(&mut self) -> &mut HostState;
    fn host_info(&self) -> HostInfo;
    fn now_ms(&self) -> f64;
}
```

- A `VPath` is absolute, `/`-separated and normalised; `..` above the root is refused, so no path
  names anything outside the sandbox. `SandboxFs` reads, writes (creating parents), lists, tests,
  removes, renames, makes directories and stats through `VPath`s only. `MemFs` (in memory, for wasm
  hosts and tests) ships with the crate; `DirFs` (feature `dir-fs`) maps a directory.
- `ExportRequest` is paged's own: `Pdf { settings: Profile(name) | Options(ExportPdfWireOptions),
  pages, to }`, `Jpeg`, `Png`, `Idml`, `Paged`. An export profile is a named set of the engine's
  export settings that a host offers; nothing in the trait is another product's preset.
- `SaveChoice` is `Save` or `Discard`; `save(doc, to, copy)` picks the format by extension
  (`.idml` IDML, anything else `.paged`).
- Documents and `HostState` live as long as the host's session, across script runs; the host is
  used from one thread and nothing in the crate is `Send`.
- `HostState` is a slot per type: an adapter keeps its own session state (preferences, id maps)
  under a type of its own; the host carries it without knowing it, and two adapters never see each
  other's. Adapter state is never a field of the trait.
- Every call answers `HostError { kind: NotFound | Denied | Invalid | Unsupported | Io | Engine,
  message }`; nothing fails silently.
- `TestHost` (feature `test-host`, native) is the host of the tests: a temporary directory as the
  sandbox, documents loaded with `CanvasModel::load`, PDF through the editor's own export session
  (`CanvasExportSession`), IDML and `.paged` through the model's writers, untitled copies and
  modified state tracked through `last_applied_seq`.

## Evidence

- `crates/paged-action/tests/it.rs`: `the_sandbox_speaks_annex_b` (the built-ins, block functions
  hoisted at function and script level, `typeof` before the block runs), and
  `a_deadline_preempts_a_busy_loop` (`for (;;) {}` with a host clock stops with `OverTime`; work
  that ends first returns its value).
- `crates/paged-script/tests/it/set_planner.rs`: an element path plans `SetElementProperty` (a unit
  string, bounds in their natural form), a virtual path plans `Set`, a refusal says why, the same
  write made through `plan::set` and through `paged.set` leaves the same state hash, and the
  editor's scripts speak Annex B. The `paged-script` integration suite (372 tests) and `paged-action`'s
  pass with Annex B on and `paged.set` on the planner. One existing test changed: `script_surface.rs`
  credits an op to the bridge by finding `Mutation::X` in its source, which now includes `plan.rs`.
- `crates/paged-host-api/tests/test_host.rs`: open, write through the model (modified), save as
  `.paged` (saved), close, reopen with the write; an untitled copy refuses to save to itself and
  saves a copy without taking its path; PDF of one page through a profile, an unknown profile
  `NotFound`, IDML and `.paged` exports, images `Unsupported`; a new facing document. Unit tests
  hold `VPath` normalisation (`..` above the root `Denied`), `MemFs` and `DirFs` to the same
  sequence, and `HostState`'s slots.
- `crates/paged-compat-ids-dom/tests/run.rs` runs scripts on the test host through the sandbox,
  with both budgets (`budgets_stop_runaway_scripts`).

## Consequences

- A value the planner reads through JSON is read once, the same way on every surface. One edge
  changed: a natural-form bounds or transform array holding `NaN` (`[NaN, 0, 10, 10]`) was taken as
  a bounds value with a `NaN` in it and is now refused (JSON has no `NaN`); a scalar `NaN` is still
  coerced as the number it is.
- `paged-script` itself still evaluates with `Script::evaluate` and its host-call deadline (ADR
  001's amendment of 2026-10-02); moving `paged.*` scripts onto `run_sliced`, which also gives them
  the whole-run work budget, is a separate change to its run loop (its promise jobs and host
  suspension).
- `paged-host` (PM-0022 Phase 0, track A) implements `DocumentHost` for the command line and the
  servers; the editor's worker keeps its own message channel.
- Adapter crates are named `paged-compat-*`; no other crate may depend on one (a CI guard follows
  with the second adapter crate).
- Opening, saving, exporting and closing documents from a script, object references,
  collections, plural operations (reading every item, setting all of them at once), reading and
  writing an object's properties and measurement units belong to paged's own scripting, built on
  this host. An adapter maps another product's names and numbers onto that object model and keeps
  only what is that product's (its enumeration and error numbers, its text indexing, its ruler
  origin, its specifiers, its dialect); [ADR 1320](1320-the-indesign-object-model-is-described-generated-and-measured.md)
  binds the InDesign description to paged's object model accordingly. When an adapter needs a
  capability paged lacks, it is added to paged's generic API first, with paged's semantics, and
  mapped in the adapter.
