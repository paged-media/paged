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
