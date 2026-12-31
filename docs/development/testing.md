# Testing: optional resources and honest skips

Some tests need something the public repository does not carry: a GPU adapter,
the private corpus, a CMYK profile, a licensed font, a generated fixture, an
external program or a running server. This page is the one convention for them.

Rust's test harness has no runtime skip. A test that cannot find its resource
returns early and reports **passed**, and nextest hides the output of passing
tests. Before this convention, 313 Rust tests passed that way without testing
anything (232 of them GPU tests on runners without an adapter); see
[`docs/archive/migration/test-inventory.md`](../archive/migration/test-inventory.md), section T3.

## The rules

1. **A skip says so.** Every skip prints `unavailable: <resource>: <reason>`
   and appends a line to `$PAGED_SKIP_LOG`. CI turns those lines into skipped
   JUnit rows and a job summary: skipped is not passed.
2. **A lane that claims a resource requires it.** `PAGED_REQUIRE_<X>=1` turns
   the skip into a failure. Every CI lane that has the resource sets it.
3. **A test that can never run without the resource is an opt-in lane**, not
   an early return: `#[ignore = "corpus: <lane>"]` plus a nextest profile.
4. **A lane that executed nothing fails.** nextest runs with
   `--no-tests=fail`, and `tooling/rust/skip-report.py` fails a lane whose
   executed count (run, minus reported unavailable) is zero.

## The helper (Rust)

`platform/shared/test-resources` (crate `paged-test-resources`, standard
library only) is a path **dev-dependency** of every Cargo workspace with such
tests (docs/adr/PM-0005), declared once in the workspace's
`[workspace.dependencies]`:

```toml
# <workspace>/Cargo.toml
[workspace.dependencies]
paged-test-resources = { path = "../../platform/shared/test-resources" }

# <crate>/Cargo.toml
[dev-dependencies]
paged-test-resources.workspace = true
```

The message and the REQUIRE check are one function, so they cannot drift apart:

```rust
use paged_test_resources::{skip, Resource};

#[test]
fn converts_through_the_working_profile() {
    let Some(icc) = paged_color::test_profiles::read_cmyk_profile(env!("CARGO_MANIFEST_DIR")) else {
        skip!(Resource::Icc, "no CMYK profile (PAGED_CMYK_PROFILE, scripts/fetch-profiles.sh)");
    };
    // …
}
```

| Item                             | What it does                                                                                                                               |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `Resource`                       | `Gpu`, `Corpus`, `Icc`, `Fonts`, `Fixtures`, `Tools`, `Server`; `key()` is the `<X>` of `PAGED_REQUIRE_<X>`.                               |
| `skip!(res, "fmt", args…)`       | `unavailable(…)`, then `return`. `skip!(res => value, …)` returns `value` (for tests that return `Result`).                                |
| `unavailable(res, reason)`       | Prints `unavailable: <resource>: <reason>`, appends it to `$PAGED_SKIP_LOG`; **panics** when `PAGED_REQUIRE_<X>=1`.                        |
| `available(res, option, reason)` | `option`, or `None` after `unavailable`.                                                                                                   |
| `corpus(lane, legacy)`           | `<corpus root>/<lane>` as a directory, or `None` after `unavailable(Corpus, …)`. `legacy` lists the lane's old `PAGED_*_CORPUS` variables. |
| `corpus_root(legacy)`            | The corpus root alone, as a `Result`.                                                                                                      |
| `tool(name)`                     | The program's path on `PATH`, or `None` after `unavailable(Tools, …)`.                                                                     |
| `env_var(res, var)`              | A configuring variable's value (for example `PAGED_SERVER_URL`), or `None` after `unavailable(res, …)`.                                    |
| `required(res)`                  | Whether `PAGED_REQUIRE_<X>=1` is set.                                                                                                      |
| `gpu_forced_off()`               | Whether `PAGED_FORCE_NO_GPU=1` asks GPU tests to behave as if there were no adapter.                                                       |
| `repo_root()`                    | The repository root.                                                                                                                       |

GPU tests in each workspace go through one device helper that calls the crate:
`image_gpu::test_support::device_or_skip` (modules/image) and the Vello test
helper in `paged-gpu` (engine/core). Both honour `PAGED_FORCE_NO_GPU`.

## Environment variables

| Variable                  | Meaning                                                                                                                                                                                        | Set by                                                                                |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `PAGED_CORPUS_DIR`        | Root of the private corpus. Each lane reads its own subdirectory (`idml`, `psd`, `docx`, `xlsx`, `pptx`, `raster`, …). Unset: `<repo root>/corpus`, the gitignored local link, when it exists. | you                                                                                   |
| `PAGED_REQUIRE_GPU`       | A test without a GPU adapter fails.                                                                                                                                                            | core `vello on lavapipe`; image `rust GPU tests (lavapipe)`, `rust GPU tests (Metal)` |
| `PAGED_REQUIRE_CORPUS`    | A corpus lane without its corpus directory fails.                                                                                                                                              | you, when running a corpus lane                                                       |
| `PAGED_REQUIRE_ICC`       | A colour test without a CMYK profile fails.                                                                                                                                                    | core `check + test`, after `scripts/fetch-profiles.sh` succeeds                       |
| `PAGED_REQUIRE_FIXTURES`  | A test without its generated fixture or build output fails.                                                                                                                                    | core `check + test`, after `scripts/regen-fixtures.sh`                                |
| `PAGED_REQUIRE_FONTS`     | A test without its (uncommitted) font fails; so does a corpus pack whose declared licensed font is missing (below).                                                                            | you                                                                                   |
| `PAGED_REQUIRE_TOOLS`     | A test without its external program fails.                                                                                                                                                     | core `check + test`, after it installs poppler; you                                   |
| `PAGED_REQUIRE_SERVER`    | A server lane without `PAGED_SERVER_URL` fails.                                                                                                                                                | you, when running the server lane                                                     |
| `PAGED_REQUIRE_FOGRA39`   | The core fidelity pixel gate (`engine/core/corpus/generated/diff.sh`) fails instead of exiting 3 (unavailable) when it has no Coated FOGRA39 profile.                                          | a runner that has the profile (none today)                                            |
| `PAGED_SKIP_LOG`          | File every skip is appended to: `binary id`, `test name`, `resource`, `message`, tab-separated.                                                                                                | every Rust test lane                                                                  |
| `PAGED_FORCE_NO_GPU`      | GPU tests behave as if there were no adapter (proves the REQUIRE path on a machine that has one).                                                                                              | you                                                                                   |
| `PAGED_CMYK_PROFILE`      | The CMYK profile the colour tests and the fidelity scripts use (`paged_color::test_profiles`).                                                                                                 | the export-diff lane                                                                  |
| `PAGED_REQUIRE_BROWSER`   | The root `tests/system/wasm-boot` checks fail instead of reporting `unavailable: browser` when no Chromium is found (`PAGED_CHROMIUM`, else playwright-core's).                                | `tests / contracts + system`                                                          |
| `PAGED_REQUIRE_PAGED_CLI` | The editor's parity suite fails instead of reporting its CLI and MCP columns unavailable when there is no native `paged` (`PAGED_CLI_BIN`, else the engine's own build).                       | editor `checks`                                                                       |

`PAGED_REQUIRE_<X>` accepts `1`, `true` or `yes`.

### Old names, still read for one deprecation period

Reading one prints a `warning: … is deprecated` line once per test process.
No CI workflow or script sets them any more.

| Old                                                                                                                                                                                                        | New                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `REQUIRE_GPU=1`                                                                                                                                                                                            | `PAGED_REQUIRE_GPU=1`                                                                                                                                                            |
| `PAGED_IDML_CORPUS`, `PAGED_GRID_CORPUS`, `PAGED_PSD_CORPUS`, `PAGED_JPEG_CORPUS`, `PAGED_PNG_CORPUS`, `PAGED_RASTER_CORPUS`, `PAGED_DOCX_CORPUS`, `PAGED_DOC_CORPUS`, `PAGED_XLSX_CORPUS`, `PAGED_CORPUS` | `PAGED_CORPUS_DIR=<corpus root>`. As `=1` they were a switch: the lane now runs when its ignored tests are asked for. As a path they named the corpus root, which they still do. |
| `PAGED_REPO_CORPUS=<dir>`                                                                                                                                                                                  | `PAGED_CORPUS_DIR` (the lane reads `<corpus>/idml/samples`); the old variable still overrides the directory.                                                                     |

`PAGED_ABR_CORPUS=1` and `PAGED_ABR_CORPUS_DIR` stay: the ABR lane reads a
separate clean-room mount, not the private corpus.

`PAGED_CORPUS_DIR` used to be the input directory of
`tooling/oracle/indesign/run-export.sh`; that is `PAGED_EXPORT_DIR`
now.

## Opt-in lanes

A test that can never run without its resource is `#[ignore = "<kind>: <lane>"]`
and belongs to a nextest profile in its workspace's `.config/nextest.toml`
whose `default-filter` lists exactly those tests. A plain run reports them as
skipped (ignored); the lane runs them:

```sh
cd engine/core   # the workspace of the engine and the joined modules (PM-0017)
PAGED_CORPUS_DIR=~/path/to/corpus PAGED_REQUIRE_CORPUS=1 \
  cargo nextest run --profile corpus --run-ignored only
# one module's lane: add its packages
#   -p image-conformance | -p docx-conformance | -p sheet-conformance
#   -p pptx-import -p pptx-export -p slide-resolve -p slide-sheet
```

The profiles live in the workspace's one configuration,
`engine/core/.config/nextest.toml`: a module that joined the workspace has no
configuration of its own.

Without `--run-ignored only` the profile selects nothing and nextest fails
("no tests to run"). Without the corpus, each test prints
`unavailable: private corpus: …` and returns; with `PAGED_REQUIRE_CORPUS=1`
it fails.

| Workspace           | Profile  | Tests | Ignore reason                                                                                                                  | Needs                                                                                                                                                              |
| ------------------- | -------- | ----- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| engine/core         | `corpus` | 14    | `corpus: idml`, `corpus: idml/samples`, `corpus: ids-scripts`                                                                  | `<corpus>/idml` (idml-export round-trips, the grid matrix, ruler guides, the repository round-trip); `<corpus>/ids-scripts` (the InDesign adapter's script census) |
| engine/core         | `lanes`  | 3     | `lane: annual (PAGED_DIGEST_GATE_ANNUAL)`, `lane: annual (PAGED_LATE_FONTS_ANNUAL)`, `lane: package diff (PAGED_DIFF_PACKAGE)` | the file the variable names                                                                                                                                        |
| engine/core (image) | `corpus` | 13    | `corpus: psd`, `corpus: jpeg (…)`, `corpus: png (…)`, `corpus: raster`                                                         | `<corpus>/psd`, the packs and `raster/` (`-p image-conformance`)                                                                                                   |
| engine/core (image) | `abr`    | 4     | `clean-room: abr (…)`                                                                                                          | the clean-room ABR mount (`PAGED_ABR_CORPUS=1`, `PAGED_ABR_CORPUS_DIR`)                                                                                            |
| engine/core (doc)   | `corpus` | 5     | `corpus: docx`                                                                                                                 | `<corpus>/docx` (`-p docx-conformance`)                                                                                                                            |
| engine/core (sheet) | `corpus` | 9     | `corpus: xlsx`                                                                                                                 | `<corpus>/xlsx` (`-p sheet-conformance`)                                                                                                                           |
| engine/core (slide) | `corpus` | 7     | `corpus: pptx`                                                                                                                 | `<corpus>/pptx` (`-p pptx-import -p pptx-export -p slide-resolve -p slide-sheet`)                                                                                  |
| apps/server/server  | `server` | 14    | `server: a running paged.server (PAGED_SERVER_URL)`                                                                            | a running server (README.md); `PAGED_REQUIRE_SERVER=1`                                                                                                             |

A new lane test joins its profile's filter in the same change.

### The vendor-pack fidelity lane (script, not a test binary)

`engine/core/scripts/pack-fidelity.py` renders every IDML pack of the private
corpus through `paged-inspect` and diffs each page against the pack's
InDesign reference PDF with `paged-diff` (ΔE2000 + SSIM). It reads the corpus
as UNPACKED directories, `<corpus>/<group>/packs/<slug>/{template.idml,
reference.pdf}`, selected from `<corpus>/config/manifest.json` by namespaced
id (`idml/<slug>`); it never reads an archive and never writes into the
corpus. Files are identified by their bytes (`PK`, `%PDF`), not their
extension. Gated packs are checked against `config/fidelity-thresholds.json`.
The render and the reference raster go through one CMYK profile (Coated
FOGRA39, or `PAGED_CMYK_PROFILE`): the render takes it as `--cmyk-profile`,
over the profile the document declares, because pdftoppm reads the PDF's
DeviceCMYK through it.

```sh
PAGED_CORPUS_DIR=~/path/to/corpus python3 engine/core/scripts/pack-fidelity.py           # every pack
PAGED_CORPUS_DIR=~/path/to/corpus python3 engine/core/scripts/pack-fidelity.py idml/<slug>
```

Reports land in `engine/core/target/pack-fidelity/` (`PAGED_PACK_FIDELITY_OUT`):
`summary.json` plus `<slug>/{pack.json,report.json,test.log}` and the worst
page's heatmap. The script's docstring lists the other variables (DPI, jobs,
timeout, `PAGED_PACK_GATE=advisory`). Exit 3 without a corpus, 2 with
`PAGED_REQUIRE_CORPUS=1`, 1 when a gated pack is over budget.

**Licensed fonts.** A pack whose reference PDF was set in a face the corpus
may not ship declares it in its `fonts.sh` as `LICENSED_FONTS=("Name=path")`,
the path empty when the machine has none. Every lane that renders packs (this
script, the editor's canvas fidelity gate `tests/fidelity/editor-packs.spec.ts`,
the corpus's own `harness/test.sh`) reports such a pack
`unavailable: font: needs licensed font <Name>` and does not render it: it is
neither passed nor failed, because a stand-in face measures the font swap.
`PAGED_REQUIRE_FONTS=1` fails it instead (exit 1, also with
`PAGED_PACK_GATE=advisory`); `PAGED_FORCE_NO_LICENSED_FONTS=1` treats every
licensed face as missing, which proves that path on a machine that has them.
The contract's tests: `engine/core/scripts/test_pack_fidelity.py` (run in
`core / fidelity`) and `apps/editor/apps/canvas/test/unit/fidelity-licensed-fonts.test.ts`.

## Proving the REQUIRE paths locally

```sh
# GPU: this Mac has an adapter, so hide it. Passes, every device test unavailable:
PAGED_FORCE_NO_GPU=1 cargo nextest run --workspace          # modules/image
# … and fails, one failure per device test:
PAGED_FORCE_NO_GPU=1 PAGED_REQUIRE_GPU=1 cargo nextest run --workspace

# Corpus removed: fails, one failure per lane test.
mkdir -p /tmp/empty-corpus
PAGED_CORPUS_DIR=/tmp/empty-corpus PAGED_REQUIRE_CORPUS=1 \
  cargo nextest run --profile corpus --run-ignored only
```

Add `PAGED_SKIP_LOG=/tmp/skips.tsv` to see what reported unavailable, and
`python3 tooling/rust/skip-report.py --lane local --junit target/nextest/ci/junit.xml
--log /tmp/skips.tsv` after a `--profile ci` run for the lane report CI writes.

## CI

| Lane                                                    | Claims                                 | What it sets                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| core `check + test` (Linux nextest, macOS cargo test)   | a CMYK profile, the generated fixtures | `PAGED_REQUIRE_ICC=1` when the profile fetch worked, `PAGED_REQUIRE_FIXTURES=1` after the regeneration; `PAGED_SKIP_LOG`; lane report                                                                                                                                                                                                                                                                                                                                                           |
| core `vello on lavapipe`                                | a GPU adapter (Mesa lavapipe)          | `PAGED_REQUIRE_GPU=1` (and the vulkaninfo check); lane report                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| core `corpus diff` (fidelity)                           | Coated FOGRA39 for the pixel gate      | nothing: no runner has the profile, so the gate reports `NOT MEASURED` (`unavailable: FOGRA39 profile`) in its step name, log, warning annotation and job summary, and as a neutral check run on the commit; the golden snapshot and the text-layer gate still gate                                                                                                                                                                                                                             |
| core `corpus diff` (fidelity), the `default-cmyk` lane  | the freely licensed CMYK profile       | the fetched Ghostscript profile as `PAGED_CMYK_PROFILE` on both sides of the same diff (Linux). Hard: every fixture with a reference is measured. Its pixel thresholds (`engine/core/corpus/generated/fidelity-thresholds.default-cmyk.json`, written by `tooling/ci/fidelity-profile-lane.mjs record` from the lane's `fidelity-default-cmyk-measured` artifact) gate from the commit that adds them; until then the step reports `RECORDED, NOT GATED`. A failed fetch reports `NOT MEASURED` |
| image `rust engine`                                     | **no GPU**                             | named "test (CPU only; device tests are unavailable here)"; the lane report lists the device tests as unavailable                                                                                                                                                                                                                                                                                                                                                                               |
| image `nextest evidence` (publish-state)                | **no GPU**                             | the lane report marks the device tests `<skipped>` in the JUnit before the upload                                                                                                                                                                                                                                                                                                                                                                                                               |
| image `rust GPU tests (lavapipe)`, `(Metal)`            | a GPU adapter                          | `PAGED_REQUIRE_GPU=1`; lane report. Measured on main: 1,192 executed, 0 unavailable on both; the no-GPU `rust engine` lane and the publish-state evidence report 282 unavailable and 910 executed                                                                                                                                                                                                                                                                                               |
| slide, doc, sheet nextest                               | nothing optional                       | `PAGED_SKIP_LOG`, `--no-tests=fail`, lane report                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| data, publish, web nextest                              | nothing optional                       | `--no-tests=fail`                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| editor `checks` (`editor / tests`), the headless editor | the native `paged`                     | `PAGED_CLI_BIN` (the run's `paged-cli` artifact) and `PAGED_REQUIRE_PAGED_CLI=1`                                                                                                                                                                                                                                                                                                                                                                                                                |
| editor Playwright (`editor / tests`)                    | **no GPU**                             | the bundled Chromium has no WebGPU adapter, so the journeys run the CPU fallback; no step claims GPU coverage (the WebGPU path runs in the local `journeys-gpu` project and the macOS showcase nightly)                                                                                                                                                                                                                                                                                         |

**The lane report** is `tooling/rust/skip-report.py`. Given nextest's JUnit
(`--junit`) it adds a `<skipped message="unavailable: …">` to every logged test
that did not fail, so the evidence read from the JUnit counts it as skipped;
given `cargo test` output (`--cargo-log`) it counts what ran. Either way it
writes the job summary and fails the lane when fewer than `--min-executed`
(default 1) tests executed.

## Fuzzing the parsers

A parser reads a file somebody else wrote. Its property is the same for every
format: arbitrary bytes are a value or a typed error, never a panic (the wasm
builds abort on one), never a hang, never an allocation past the parser's
limits. Two cargo-fuzz workspaces hold the targets, each outside the engine
workspace so the ordinary build and nextest never compile them:

- `engine/core/fuzz` (`engine / fuzz`, `.github/workflows/engine-fuzz.yml`):
  IDML (`idml_import`, `idml_parts`), the native model part and the `.paged`
  container (`paged_model`, `paged_container`), PSD/PSB (`psd`),
  PostScript/EPS within small limits (`postscript`), the OPC reader and the
  OOXML XML readers (`ooxml_opc`, `ooxml_xml`), Word (`docx_import`,
  `docx_parts`), PowerPoint (`pptx_import`, `pptx_parts`), data expressions
  (`data_expr`), DXF (`dxf`), SVG import (`svg_import`), the raster decoders
  (`raster`) and PDF import (`pdf_import`).
- `modules/sheet/fuzz` (`sheet / fuzz`): the formula parser and the XLSX
  reader.

Each has its own `Cargo.lock`. After adding a dependency to an engine or module
crate, run `cargo metadata --offline > /dev/null` in both and commit what it
changes. `core / ci` compiles the targets with `--locked`, so a lock file out of
date or a function that moved fails there, not at night.

A `*_parts` target rebuilds a sound package with one part replaced by the
input (its first byte picks the part), so a mutation reaches the part readers;
a mutated zip mostly fails its checksums first.

```bash
cd engine/core/fuzz
cargo test                                         # stable: every target over seeds/ and regressions/
ENGINE_FUZZ_TARGET=psd cargo test                  # one target
cargo +nightly fuzz run --fuzz-dir . psd           # needs nightly and cargo-fuzz
cargo +nightly fuzz run --fuzz-dir . psd -- -max_total_time=60 -rss_limit_mb=2048
cargo test -- --ignored write_hostile_seeds        # write the built seeds again
```

- **Bodies.** Each target is a function of `src/lib.rs`; `fuzz_targets/<name>.rs`
  only hands libFuzzer's bytes to it. `tests/smoke.rs` runs the same functions
  on the pinned stable toolchain over every seed, every reproducer and a fixed
  set of truncations and byte flips of each seed, and names the input that
  panics. It is the first job of the nightly workflow.
- **Seeds** are `seeds/<target>/`: small real files copied from the
  repository's fixtures, and the hostile inputs of the parsers' limit tests
  (`src/hostile.rs` builds them; a test holds the committed files to it).
  libFuzzer's working corpus (`corpus/`) and its findings (`artifacts/`) are
  not tracked.
- **A crash** is uploaded by the nightly run as the artifact
  `fuzz-<target>` and fails it; a failing scheduled run opens an issue
  (`scheduled-failure-issue.yml`). Minimise it (`cargo +nightly fuzz tmin`),
  commit it as `regressions/<target>-<what>.bin` and fix the parser; the
  reproducer stays and is run on every smoke run and seeded every night. One
  that is committed before its fix is listed in `regressions/KNOWN` with what
  it shows: the smoke run reports it as open instead of running it
  (`ENGINE_FUZZ_KNOWN=1 cargo test` runs it), and the nightly run keeps it
  out of the corpus; the fix removes the line.
- **Budget.** Nightly, 13.5 minutes a target (about the inputs of ten
  minutes at one codegen unit: the build's sixteen run about a quarter
  slower), a 60 s timeout for one input, 2 GB of memory, inputs up to 1 MiB.
  Never on a push.
- **Build.** Release semantics: no debug assertions (a dependency's
  `debug_assert!` on a malformed file is not a crash a user meets), overflow
  checks on. `cargo fuzz run --release` in the workflow, `[profile.dev]` of
  the fuzz workspace for the smoke run. The nightly builds every target once,
  instrumented, with sixteen codegen units a crate (`--codegen-units 16`; with
  cargo-fuzz's default of one, ooxmlsdk's generated DOM alone took about all
  of a hosted runner's memory) and under a memory watchdog
  (`tooling/ci/memory-watchdog.sh`): a build that outgrows the runner's memory
  and swap fails with the crate's name instead of losing the runner and its
  log.

Not reached by a target: `paged-renderer`'s `container::open_document` itself
(the crate links the rasterizers; `paged_container` runs its steps through
`idml-import` and `paged-store`).

## Not yet converted

- **TypeScript tests** keep their own switches (`REQUIRE_REAL_ENGINE`,
  `REQUIRE_REAL_BROWSER`, `REQUIRE_REAL_WASM`, …) rather than the Rust helper. The nine
  that passed without running when a resource was missing (the T0 scan) no longer do:
  `platform/extensions/packages/plugin-sdk/test/react-free-import.spec.ts` (2) builds the
  bundle it asserts on (the bundling step of the package's own `build` script, into a
  temporary directory); `modules/image/glue/test/type.spec.ts` (2) reads a committed font
  (`engine/core/corpus/fonts/Roboto-Regular.ttf`, Apache-2.0, its licence beside it);
  `modules/image/glue/test/retouch-tools.spec.ts` (4) skips with an `unavailable: build
output` reason when the image-js wasm is not built and runs under `REQUIRE_REAL_WASM=1`,
  which image-ci sets after building it; `apps/editor/apps/canvas/tests/default-italic-face.spec.ts`
  (1) was not a skip (its early return was inside `page.evaluate` and asserted), and now
  throws there instead. A plugin test that needs a module's wasm follows the same rule
  ([`platform/extensions/docs/testing-plugins.md`](../../platform/extensions/docs/testing-plugins.md)).
- **Corpus lanes in CI:** the corpus is private, so no CI lane runs them.
  Run them locally (above).

## Checks that hold the lanes themselves

These run in `fmt / bun fmt` (job `repository hygiene`) on every push; each has
its tests beside it in `tooling/ci/`.

- **Every test file is in a lane** (`tooling/ci/test-lanes.mjs`,
  `test-lanes.json`). The map names, for each group of JavaScript/TypeScript
  test files, the workflow and the command text of the step that runs them.
  A test file outside every lane fails the check, and so does a lane whose
  step is no longer in its workflow. A file no CI step can run (it needs a
  WebGPU adapter, the private corpus, a local Office install) is listed under
  `unlaned` with that reason: listed is not run.
- **No private path** (`tooling/ci/private-paths.mjs`,
  `private-paths-allow.json`): no home directory, named local volume, per-user
  tool state or private-repository citation in a tracked file. The pre-commit
  hook runs it on the staged files.
- **Every loss code is registered** (`tooling/ci/loss-codes.mjs`): each code
  the engine and the modules put on a loss entry or a diagnostic is in
  [`docs/reference/loss-codes.json`](../reference/loss-codes.json) with its
  component, severity and meaning (the page
  [`loss-codes.md`](../reference/loss-codes.md) is written from it). A code
  the source emits that the list lacks fails, and so does a listed code
  emitted nowhere; `--write` brings the list to the tree and leaves a new
  code's meaning empty, which fails until it is written.

Three more hold what CI does with its results:

- **A deploy needs the commit's checks.** `release.yml`'s `deploy` job needs
  its `checks` job, which waits for every workflow the push started for the
  commit and fails unless all of them succeeded
  (`tooling/ci/await-commit-checks.mjs`).
- **The engine wasm is built once per commit.** `engine / wasm`
  (`.github/workflows/engine-wasm.yml`) builds it on every push to main;
  `.github/actions/engine-wasm` in every other workflow restores that build,
  waiting for it on a miss. It waits only for a run that is queued or
  running: when the builder has failed or was cancelled, or the commit has no
  builder run (a dispatched run on a work branch, unless `engine-wasm.yml` was
  dispatched there with it), the job builds at once
  (`.github/actions/engine-wasm/wait-for-builder.sh`, tested by
  `wait-for-builder.test.sh`). The same workflow holds the shipped wasm files to
  the sizes in `tooling/ci/engine-wasm-sizes.json`
  (`tooling/ci/wasm-size-ratchet.mjs`): an artifact may only grow with an edit
  of that file.
- **A failing scheduled run opens an issue**
  (`.github/workflows/scheduled-failure-issue.yml`), and the first green night
  closes it.
