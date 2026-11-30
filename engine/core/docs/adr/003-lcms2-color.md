# ADR 003 — Color CMM: lcms2 native, qcms on wasm

**2026-06-07 · decision record · status: ACCEPTED (records a split shipped in
code; carries known parity debt).**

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
