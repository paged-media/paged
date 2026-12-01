# ADR 003 — Color CMM: one CMM, tintbox, on every target (was: lcms2 native, qcms on wasm)

**2026-06-07 · decision record · status: ACCEPTED (records a split shipped in
code; carries known parity debt). AMENDED 2026-11-30: the decision below is replaced by one CMM
on native and wasm32, tintbox (Little CMS 2.19 in Rust); see the amendment at the end.**

**Sources:** `crates/paged-color/Cargo.toml:17-31` (`lcms2 = "6"`
native-only; `qcms = "0.3"` target-gated to wasm32 + compiled natively for the
parity test); `crates/paged-color/src/cmm.rs:139` (the `Cmm` trait abstracts
"lcms2 native / qcms wasm32"), `:311-315` (Lab handling diverges on wasm),
`:399` (`mod native_export`), `crates/paged-color/tests/parity.rs` (lcms2-vs-qcms
side-by-side bake-off); the original design spec, §9.2 ("lcms2 compiled to WASM" —
never happened).

## The decision

**Color management uses lcms2 (the C library, via `lcms2-sys`) on native
targets and qcms (Mozilla's pure-Rust ICC library, ships in Firefox) on
wasm32 — not a single pure-Rust CMS, and not lcms2-compiled-to-wasm as
the original design spec (§9.2) promised.** The `Cmm` trait (`cmm.rs:139`) is the seam; the
lcms2-vs-qcms split never leaks past it.

## Why (reconstructed rationale)

The native side is a deliberate fidelity-first choice; the wasm side is a
toolchain-forced substitution — **reconstructed** from the Cargo.toml comments
and the parity test, not a prior written decision:

- **Fidelity-first on native (where the gate runs).** lcms2 is the reference CMM
  (Relative Colorimetric + BPC); the fidelity gate's ΔE2000 budget is measured
  on the native path. Re-implementing a CMS in pure Rust to ΔE ≤ 1.0 mean / 2.5
  p99 was not worth it when the industry-standard C library exists.
- **qcms on wasm because lcms2-in-wasm was not pursued.** Rather than carry the
  C cross-compile lane into the wasm build (the same toolchain cost
  [ADR 001](001-boa-over-quickjs.md) rejected for QuickJS), the wasm path uses
  qcms — pure-Rust, CMYK + ICCv4, battle-tested in Firefox. The original design
  spec's "lcms2 to WASM" silently became "qcms on wasm."

## Consequences

- **Native/wasm ΔE divergence is a known, measured debt.** The two engines are
  not byte-identical; `tests/parity.rs` compiles qcms *natively* specifically to
  run lcms2 and qcms on the same inputs and bound the divergence (the CMM
  bake-off evidence). The fidelity gate runs on native (lcms2) only — so the
  *shipped* path (wasm/qcms) is verified by the parity test, not by the gate.
- **Lab handling differs on wasm.** qcms exposes no Lab transform, so Lab colors
  are resolved analytically to sRGB first on wasm (`cmm.rs:311-315`); native
  lcms2 does Lab↔CMYK directly. This is the most likely source of any residual
  ΔE gap.
- ICC-on-wasm remains listed in the internal renderer gap list; the parity test
  is the guard that the wasm substitution stays inside the fidelity envelope.

## Note — 2026-10-24 ([ADR 1032](1032-one-cms-with-intents-and-bpc.md))

The paint path described here is unchanged. Beside it, `paged_color::cms` drives lcms2, qcms
and moxcms through one API with explicit intents and black-point compensation; placed CMYK
rasters on wasm32 now convert through moxcms with BPC rather than through qcms.

## Note — 2026-11-18: one lcms2, the vendored one

`lcms2-sys` links the lcms2 that `pkg-config` finds on the build machine and builds its own
vendored copy only when it finds none. A macOS CI image that gained Homebrew's lcms2 2.20 (a
dependency of its preinstalled Java) therefore built the engine against 2.20 instead of the
vendored 2.19 that Linux and the earlier images used, and its 8-bit CMYK conversion wrote
different samples: the image module's Photoshop readback (`psd_write_photoshop.rs`,
`converted-cmyk-8.psd`) no longer matched the file Photoshop had opened. `paged-color` now
turns on lcms2's `static` feature, so every native build compiles the lcms2 that `Cargo.lock`
pins and no host library takes part. Moving to a newer lcms2 is a `lcms2-sys` update, and an
update that changes converted samples asks for that readback to be recorded again.

## Note — 2026-11-29: the pinned lcms2 is yanked, and the next one changes perceptual output

`Cargo.lock` pins `lcms2` 6.2.0 / `lcms2-sys` 4.0.7 (Little CMS 2.19); both crate versions are
yanked on crates.io, which the supply-chain audit reports as a warning. Moving to `lcms2` 6.3.0 /
`lcms2-sys` 4.2.0 (Little CMS 2.20) was measured on grids through Photoshop's CMYK profile (from
the fixture `mode-conversions/cmyk-8.cmyk.psd`) and Ghostscript's `default_cmyk.icc`:

| Conversion                                           | Largest change, 8-bit levels |
| ---------------------------------------------------- | ---------------------------- |
| relative colorimetric with BPC (the render default)  | 1, in under 100 of 22 M samples |
| absolute colorimetric; relative without BPC          | 0                            |
| perceptual and saturation, Photoshop's profile       | 0                            |
| perceptual and saturation, `default_cmyk.icc`        | 4 (mean 0.35, darker colours most) |

The update is therefore not a lockfile change alone. It makes
`cmyk_transforms_match_lcms2_per_intent_and_bpc` fail (the engine's software BPC path is ΔE 1.76
from lcms2's direct perceptual pipeline on `default_cmyk.icc`, bound 1.0), and it changes the two
`converted-cmyk-*` cases of the Photoshop readback by rounding noise. Open decision: follow
Little CMS 2.20's black-point behaviour in `paged-color/src/cms/bpc.rs`, or widen that bound and
accept the difference. Either way the readback is recorded again in the same change. Until then
the pinned versions stay.

## Note — 2026-11-30: tintbox, forked and made fast, beside lcms2

The owner decided to replace lcms2 with tintbox (crates.io `tintbox` 0.5.0, MIT), a pure-Rust
reimplementation of Little CMS 2.19.1, on native and wasm32 alike, forked into the repository and
optimised before the switch. This note records the evaluation, the fork and the optimisation;
the default backend has not changed.

**Evaluation.** `cms::Backend::Tintbox` (paged-color feature `tintbox`, `src/cms/tint.rs`) builds
each leg the way `src/cms/lcms.rs` does: the same built-in profiles held in memory, the same
formats, lcms2's default optimizer chain (`OptimizationStrategy::Lcms2Compat`) and the BPC flag.
`tests/tintbox_parity.rs` converts dense grids through both under every intent with and without
BPC. With the corpus profile, the built-ins, Adobe's FOGRA39/GRACoL/Japan profiles installed
locally and the operating system's RGB, CMYK and gray profiles: 880 conversions, 218 M 8-bit
samples, none different; float results at most 5.8e-11 apart. The published crate was slower:
4.2 MP sRGB → CMYK in 137 ms against lcms2's 70, CMYK → sRGB in 447 ms against 110, with
transform construction about as fast. Its `simd` feature made no difference under
`Lcms2Compat`.

**The fork.** `vendor/tintbox`, wired through `[patch.crates-io]` in `Cargo.toml` and
`fuzz/Cargo.toml`; `vendor/README.md` records the release, its checksum and the refresh, and
every change is `vendor/tintbox.patch` (three files, about 450 lines added and 280 removed).
What it changes:

- the n-D interpolators cloned the interpolation parameters, three heap allocations, for every
  pixel at every level; they now read the shifted domain as a sub-slice, and the 4-input kernel
  chooses the tetrahedron once for both K slices, as lcms2's `Eval4Inputs` does;
- the 16-bit tetrahedral kernels (lcms2's `TetrahedralInterp16` and `PrelinEval8`) choose their
  case once per pixel, as a path through the cell, and run every channel through one
  branch-free step with one contiguous load per node. `Rest` is the same three wrapping
  products added in another order, so it is the same value;
- `PrelinEval16` without linearization curves interpolates on the caller's buffers instead of
  two 128-sample scratch copies;
- `do_transform` runs the plain 8-bit formats through an inlined unpack and pack, specialised by
  channel count, with lcms2's one-pixel cache (`CachedXFORM`).

None changes an output byte: the parity test, whose 8-bit grids now also repeat every third
pixel so the cache answers part of each run, gives 880 conversions, 291 M 8-bit samples, none
different, float at most 5.8e-11 apart. CI runs it on the built-ins and the corpus profile
(core-ci's `tintbox parity` step) and checks the feature on wasm32.

**Measured** (`examples/cms_speed.rs`, release, one arm64 Mac, `default_cmyk.icc`, 4.2 MP,
milliseconds to convert, build in brackets; the float rows convert 1 MP):

| Conversion                  | lcms2      | tintbox 0.5.0 | fork       | fork / lcms2 |
| --------------------------- | ---------- | ------------- | ---------- | ------------ |
| sRGB → CMYK, relative + BPC | 69 (8.4)   | 137 (9.3)     | 68 (9.3)   | 0.98         |
| sRGB → CMYK, perceptual     | 69 (7.6)   | 137 (8.2)     | 68 (8.3)   | 0.99         |
| CMYK → sRGB, relative + BPC | 109 (18.6) | 445 (24.9)    | 93 (19.9)  | 0.85         |
| CMYK → sRGB, perceptual     | 109 (18.7) | 447 (24.5)    | 93 (19.4)  | 0.86         |
| CMYK → CMYK, relative + BPC | 115 (17.7) | 459 (23.8)    | 80 (18.3)  | 0.69         |
| sRGB → gray 2.2             | 44 (3.5)   | 99 (4.8)      | 61 (4.9)   | 1.37         |
| gray 2.2 → sRGB             | 39 (0.6)   | 73 (0.8)      | 47 (0.8)   | 1.20         |
| sRGB → CMYK, float          | 227 (8.4)  | 220 (8.9)     | 223 (9.1)  | 0.99         |
| CMYK → sRGB, float          | 218 (18.5) | 296 (24.9)    | 230 (20.0) | 1.06         |

These are the default input, a repeating pattern whose interpolation branches a branch
predictor partly learns. On the `photo` input (gradients with a few levels of noise, so the
tetrahedron of each pixel is unpredictable) lcms2's branching kernels slow down and the fork's
do not: sRGB → CMYK 117 against 69, CMYK → sRGB 134 against 94, CMYK → CMYK 139 against 81,
sRGB → gray 95 against 61; gray → sRGB, which has no such branch, 39 against 48.

On wasm32 (`wasm32-wasip1` under Node's WASI, built with the stable toolchain, which carries
that target; no SIMD) the fork converts 4.2 MP sRGB → CMYK in 116 ms (0.5.0: 214; moxcms: 268)
and CMYK → sRGB in 130 ms (0.5.0: 496; moxcms: 297; qcms, without BPC: 120).

Open: the float path is lcms2's unoptimised pipeline in both CMMs, about ten times slower than
moxcms and qcms, which matters where the image module converts whole images in float; the two
gray conversions are within 1.4× of lcms2 on the pattern input. paged-color's `apply_u8`
copies every pixel into and out of a chunk buffer, a cost every backend pays.

## Amendment — 2026-11-30: one CMM, tintbox, on every target

**The decision is replaced.** Colour management in the engine and its modules is one CMM on
native and wasm32 alike: tintbox, the pure-Rust reimplementation of Little CMS 2.19, built from
the fork in `vendor/tintbox`. Little CMS itself (lcms2, the C library) is no longer a dependency
of any build that ships; it stays a `[dev-dependencies]` oracle of the tests that hold tintbox to
it (paged-color's `tests/tintbox_parity.rs` and `tests/cms.rs`, image-cms's oracle tests). qcms is
gone from every graph. moxcms is no longer a dependency of paged-color, paged-raster or image-cms
(it remains in the graph only through `image` and `hayro-interpret`, which use it for their own
purposes).

**Why.** The browser now converts exactly as a native build does, and both as Little CMS 2.19
does: the wasm32 paint path was qcms (perceptual, no BPC) and the wasm32 raster path moxcms with
this crate's software BPC, each a measured distance from the native render. No C reaches a build,
so nothing depends on a host library (the 2026-11-18 note) or a cross-compiler, and the native
output is unchanged byte for byte. The fork is faster than the C library on every 8-bit
conversion measured and three to four times faster on the float path.

**What the switch is in code.**

- `paged_color::cms` has no backends: `Transform::new(src, layout, dst, layout, rendering)` builds
  a tintbox conversion as Little CMS builds it (the built-in profiles in memory, the packed
  formats, the intent and BPC flag; lcms2's optimizer chain for 8-bit pixels, the unoptimised
  float pipeline for float ones). `Transform::new_exact` evaluates 8-bit pixels through the whole
  pipeline instead of the precalculated device link (lcms2's `cmsFLAGS_NOOPTIMIZE`); the image
  module's CMYK ingest uses it (image ADR 457, amendment of 2026-11-30).
- `IccTransform` and `IccCmm` (the renderer's paint path, the export destination, the gamut probe)
  build the same tintbox transforms the lcms2 code built, including the built-in Lab profile with
  the white the code always passed (it sets that profile's media white, which absolute
  colorimetric reads). On wasm32 the paint path's default is now relative colorimetric with BPC,
  as on native (it was qcms perceptual).
- Removed: `cms::Backend` (and with it `is_available`, `preferred`, `has_native_bpc`,
  `reaches_pcs`), `BpcMode`, the software black-point compensation (`cms/bpc.rs`, Adobe's algorithm
  reimplemented for moxcms; Little CMS has its own) and its `Compensated` pipeline, the lcms2,
  qcms and moxcms backends (`cms/lcms.rs`, `cms/qc.rs`, `cms/mox.rs`), the features `moxcms` and
  `tintbox`, `IccError::Lcms`, the qcms bake-off test (`tests/parity.rs`), the `icc_smoke` example,
  and image-cms's `QcmsEngine` and `MoxcmsEngine` (one `TintboxEngine` serves both lanes).
  `BpcApplied::Native` / `Software` became `Applied`.
- The profiles the engine embeds in what it writes (an sRGB, "Gray Gamma 2.2") were written by
  moxcms; they are now data (`cms/embedded.rs`, the same bytes), so exports and saved documents
  are unchanged and Photoshop's PSD readback still holds.

**Parity** (2026-11-30, `tests/tintbox_parity.rs` with the built-in sRGB and gray, the two
embedded profiles, the corpus CMYK profile and, locally, Adobe's FOGRA39, GRACoL 2006 and Japan
Color 2001 Uncoated, Adobe RGB, the operating system's Display P3, sRGB, CMYK and gray 2.2
profiles): 1,254 conversions under every intent with and without BPC, optimised and exact,
1,049 M 8-bit samples (dense grids, repeated pixels and 40,000 pseudo-random pixels each), none
different; Lab to and from every profile; the renderer's paint, export and gamut transforms on
every CMYK profile, none different; 359 M float samples at most 5.8e-11 apart (RGB matrix-shaper
conversions near black), held under 1e-9. On a wasm32 build (`wasm32-wasip1` under Node's WASI)
the 8-bit and float outputs of the probe conversions are the same bytes as the native ones.

**The fork, this round** (every change is in `vendor/tintbox.patch`; none changes a value):

- 8-bit pixels: the device links Little CMS precalculates (its 3-input tetrahedral and 4-input
  interpolators, `PrelinEval8`) run as kernels for the known channel counts, resolved once per
  call instead of per pixel; a one-channel 8-bit transform (gray) reads a 256-entry table of its
  own outputs, built at construction by the same evaluation.
- Float pixels: the unoptimised pipeline runs through tintbox's batched evaluator, with its
  stages read out once: tabulated curves, builtin parametric curves (the reversed sRGB curve's
  breakpoint, a `pow` of the parameters alone, computed once instead of per sample), the first
  stage's curves at the 256 values an 8-bit sample widens to, fixed-size matrices and CLUT
  kernels, and runs of tabulated curves and 16-bit CLUTs on 16-bit words (each such stage
  quantizes its input first; between two of them the float path widens a word and quantizes it
  back, which is the identity on every word, checked when the run is built). Plain float formats
  unpack and pack inline, and the evaluator's scratch is sized to the pipeline's width rather
  than 128 channels (it zeroed 12 MB per call).

**Measured** (`examples/cms_speed.rs`, release, one arm64 Mac, `default_cmyk.icc`, 4.2 MP, ms to
convert; float rows 1 MP). Native, every CMM through the same harness (the multi-backend harness
the earlier note measured with), the `pattern` input:

| Conversion                  | lcms2 | qcms | moxcms | fork, 2026-11-29 | fork, now | now / lcms2 |
| --------------------------- | ----- | ---- | ------ | ---------------- | --------- | ----------- |
| sRGB → CMYK, relative + BPC | 69    | —    | 97     | 68               | 56        | 0.81        |
| sRGB → CMYK, perceptual     | 67    | —    | 45     | 68               | 56        | 0.85        |
| CMYK → sRGB, relative + BPC | 105   | 76   | 106    | 93               | 81        | 0.77        |
| CMYK → CMYK, relative + BPC | 112   | —    | —      | 80               | 81        | 0.72        |
| sRGB → gray 2.2             | 44    | —    | 21     | 61               | 43        | 0.97        |
| gray 2.2 → sRGB             | 38    | 22   | 20     | 47               | 31        | 0.80        |
| sRGB → CMYK, float          | 218   | —    | 23     | 223              | 64        | 0.29        |
| CMYK → sRGB, float          | 209   | 20   | 25     | 230              | 73        | 0.35        |

On the `photo` input (unpredictable tetrahedra) the fork is 0.50–0.64 of lcms2 on the CLUT
conversions and 0.47 on sRGB → gray. Through the new `paged_color::cms` (which no longer copies
packed pixels), tintbox against the C library directly: 0.65–0.74 on the CLUT conversions, 0.97
sRGB → gray, 0.57 gray → sRGB, 0.28 and 0.34 float (`pattern`).

wasm32 (`wasm32-wasip1` under Node's WASI, the stable toolchain, no SIMD), the same harness:

| Conversion                  | qcms | moxcms | fork, now (old harness) | fork, now (`cms` today) |
| --------------------------- | ---- | ------ | ----------------------- | ----------------------- |
| sRGB → CMYK, relative + BPC | —    | 256    | 84                      | 46                      |
| sRGB → CMYK, perceptual     | —    | 110    | 86                      | 46                      |
| CMYK → sRGB, relative + BPC | 118  | 290    | 100                     | 62                      |
| CMYK → CMYK, relative + BPC | —    | —      | 113                     | 73                      |
| sRGB → gray 2.2             | —    | 39     | 57                      | 25                      |
| gray 2.2 → sRGB             | 38   | 34     | 49                      | 17                      |
| sRGB → CMYK, float          | —    | 58     | 104                     | 93                      |
| CMYK → sRGB, float          | 42   | 66     | 104                     | 93                      |

(The fork before this round, on wasm32: 8-bit sRGB → CMYK 112, CMYK → sRGB 125, sRGB → gray 87,
gray → sRGB 80; float through the unoptimised pipeline 266 and 258 measured directly.)

**The float path is not within 1.5× of moxcms on wasm32**: 1.8× (sRGB → CMYK, 104 against 58) and
1.6× (CMYK → sRGB, 104 against 66) through the same harness; through `cms` today 93 ms, 1.6× and
1.4×. It has to compute what Little CMS computes to stay within the
parity tolerance, and Little CMS's float pipeline evaluates the profiles' curves and PCS
conversions analytically: sRGB → CMYK through a Lab-PCS profile takes three cube roots
(`pow(t, 1/3)`, XYZ → Lab) per pixel, CMYK → sRGB three `pow`s (the reversed sRGB curve); on
wasm32 a `pow` costs 11 ns (6 natively), and taking the calls out in an experiment saved 33 ms
of a direct sRGB → CMYK megapixel (121 → 88 ms, before the formatter and scratch changes; it is
89 ms with them). moxcms tabulates the curves and interpolates in float,
which is not Little CMS's arithmetic. Natively the float path is three to four times faster than
lcms2's, the CMM native builds used. The image module's whole-image conversions (its colour modes)
are float.

**Behaviour that changed.** Native: nothing the renderer, raster decode or PDF export converts
(the same Little CMS 2.19 results). The image module's display lane (was qcms) and print lane (was
moxcms) are Little CMS's now, its CMYK ingest evaluating the profile (image ADR 457, amendment of
2026-11-30). wasm32: everything converts as natively.

**Little CMS 2.20.** The open decision of the 2026-11-29 note changes shape: moving to 2.20 now
means following its changes in tintbox (they change perceptual output on `default_cmyk.icc` by up
to 4 levels), with the parity test against lcms2-sys 2.20 as the oracle; the software BPC that
measured ΔE 1.76 there is gone.

## Note — 2026-12-01: the float path's XYZ → Lab takes `cbrt`

The owner chose speed for the float path's cube roots over bit-equality with Little CMS's float
arithmetic. tintbox's batched float evaluation now runs the XYZ → Lab stage as `Xyz2LabFloat`,
with `f64::cbrt` for the root of `f(t)` instead of `powf(1.0 / 3.0)` (`vendor/tintbox.patch`,
`src/opt/batched.rs`). The root is within an ulp either way, so a float result moves by about
1e-16 before it is narrowed to f32; the parity test's float comparison against lcms2 is at most
2.9e-11 apart on every pair it runs (its bound is 1e-9). Only float transforms take that stage:
the 8- and 16-bit evaluations and the optimiser's CLUTs keep `Stage::eval`, and every 8-bit
sample of the parity test is still lcms2's byte.

Measured the way the table above was (4.2 MP with float on a quarter; ms):

| Conversion          | native lcms2 | native tintbox, before → now | wasm32 moxcms | wasm32 tintbox, before → now |
| ------------------- | ------------ | ---------------------------- | ------------- | ---------------------------- |
| sRGB → CMYK, float  | 215          | 64 → 38                      | 58            | 93 → 76 (1.30× moxcms)       |
| CMYK → sRGB, float  | 204          | 73 → 69                      | 66            | 93 → 95 (1.44× moxcms)       |

Both float conversions are within 1.5× of moxcms on wasm32 now. CMYK → sRGB had no XYZ → Lab
stage to change: its `pow`s are the reversed sRGB curve's, and it was within 1.5× before.
