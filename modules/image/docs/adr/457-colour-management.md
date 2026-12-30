# ADR 457 — Colour management: one seam, one engine for display and one for print

- **Status:** Accepted. Recorded retroactively on 2026-10-02 from the code at `f7d21e5`.
- **Scope:** `image-cms`, and its two callers `image-engine/src/display.rs` and `image-engine/src/cmyk.rs`

## Context

Image files carry ICC profiles: RGB files tagged with a space other than sRGB, and CMYK
JPEGs. The plugin has to bring their pixels into one RGB space before its kernels run, and
what it shows inside a frame should agree with what the host renders around it.

The repo states why each engine was taken. qcms is "the exact build core uses (qcms 0.3,
`cmyk` + `iccv4-enabled`), so "the page" and "the image editor" agree by construction"
(`image-cms/src/qcms_engine.rs:20-22`). The same header (`:22-24`) lists the limits accepted:
"no BPC, 8-bit endpoints, Perceptual/RelCol-centric intents". The moxcms backend's header
says it was chosen for what core's qcms build lacks, and names handling of all four
rendering intents, CMYK ingest and ICC v4 pipelines; it is pure Rust with no C FFI
(`image-cms/src/moxcms_engine.rs:19-25`). lcms2 is a C library; `image-cms/Cargo.toml:31-33`
keeps it out of the shipped build under "the plugin's no-C-in-default-build rule".

## Decision

Colour management sits behind one trait, `CmsEngine`, with two backends: `QcmsEngine` for
the display path and `MoxcmsEngine` for the print lane. lcms2 is a test oracle only.

- `CmsEngine::compile(src, dst, intent, bpc)` returns a `CompiledTransform` that converts
  interleaved RGBA8 in place. `compile_cmyk_to_rgba8` is a second trait method whose default
  returns `CmsError::Unsupported`; only `MoxcmsEngine` overrides it.
- In the shipped path the transforms run on the CPU, once, at decode: "transform at decode,
  keep every kernel untouched" (`image-engine/src/display.rs:30`). An 8-bit PNG or JPEG that is
  not CMYK and has an embedded profile goes through `QcmsEngine` to sRGB. A CMYK JPEG with
  an embedded CMYK profile goes through `MoxcmsEngine`. Both calls pass `Intent::Perceptual`
  and `bpc = false`. The destination is an sRGB profile that moxcms synthesises
  (`working_srgb_profile`); no ICC file is bundled.
- A profile problem does not fail the decode. Without a profile, or with one that does not
  compile, RGB pixels pass through unchanged and the image is reported as "sRGB assumed".
  CMYK without a usable profile is converted by the multiplicative ink formula: "there is
  no free, redistributable reference CMYK profile to assume" (`image-engine/src/cmyk.rs:38-39`).

## Evidence

- `image-cms/src/lib.rs:172-200` — `CmsEngine`, with the defaulted CMYK method
- `Cargo.toml:56`, `image-cms/Cargo.toml:21`, `:28`, `:21` — qcms 0.3 with `cmyk` and
  `iccv4-enabled`, moxcms 0.8.1, lcms2 under `[dev-dependencies]`
- `core: crates/paged-color/Cargo.toml:24` — core's wasm qcms: same version, same features
- `image-engine/src/ingest.rs:685-710` — the decode bridge: the CMYK cast, then the display
  transform for the other layouts
- `image-engine/src/display.rs:97-118`, `image-engine/src/cmyk.rs:73-88` — the two calls, with fallbacks
- `image-cms/tests/it/parity.rs:54`, `image-cms/tests/it/cmyk_lane.rs:70-76` — the bounds against
  lcms2: 3/255 per channel for RGB; 20/255, and 8/255 away from paper white, for CMYK

## Alternatives considered

lcms2 as a shipped engine: `image-cms/Cargo.toml:18-20` says "Unlike core, the plugin does
NOT ship lcms2 natively" and keeps it as an oracle. No other alternative is recorded.

## Consequences

Agreement with the page rests on `Cargo.toml:56` staying equal to core's declaration. The
plugin takes no dependency on core, so the two lines are maintained separately.

"Apply on GPU" is not built. `image-cms/src/lib.rs:25-29` and `:86-88` describe a baked
3D LUT sampled by a `cms.apply` kernel as the production path. `bake_lut` and `GpuLut`
exist, but `registry/kernels.yaml` has no `cms.apply` row and `bake_lut` is called only
from `image-cms/tests/it/parity.rs`.

Not every source is managed. The PSD composite decode does not surface the file's profile
and reports "sRGB assumed" (`image-engine/src/ingest.rs:562-565`). A 16-bit RGBA PNG returns
before the transform and is reported the same way, with or without a profile (`:643-665`).
The CMYK fallback is not recorded separately. `cmyk8_to_rgba8` returns whether the
conversion was colour-managed; the caller discards that value (`image-engine/src/ingest.rs:690`)
and sets `DisplayTreatment::Managed` for every CMYK source (`:706-707`), although
`image-engine/src/cmyk.rs:43-46` says the fallback is flagged.

The print lane's range is not reachable by a user. Both shipped calls pass Perceptual;
`MoxcmsEngine::compile` (RGB to RGB) has no caller outside tests; no soft proof and no CMYK
export exist. Black-point compensation is recorded but has no effect in either backend
(`image-cms/src/qcms_engine.rs:26-29`, `image-cms/src/moxcms_engine.rs:44-53`).
The stated reason for moxcms includes CMYK and ICC v4, yet qcms is built with its `cmyk`
and `iccv4-enabled` features; `QcmsEngine` itself builds RGBA8-to-RGBA8 transforms only
(`image-cms/src/qcms_engine.rs:71-77`). Two comments are behind the code:
`registry/cms.yaml:86-90` says the CMYK lane is not wired into `image-js`, and
`image-engine/src/ingest.rs:29-33` says the decode bridge does no CMS cast.

## Amendment — 2026-10-05: CMYK PSDs, the intent convention, the reported treatment

The decision stands (one seam, moxcms for the print lane, CPU at decode). What changed:

- **CMYK PSDs are converted, through one transform per file.** `image-engine/src/cmyk.rs`
  `InkTransform` compiles the file's embedded profile (resource 1039) once; the merged
  composite (`decode_psd`) and every layer plate of a layered open
  (`PsdFile::layer_plates_rgba8_via`) go through it, so the two opens cannot disagree by
  construction. `image-psd` stays CMS-free: it hands back ink (`composite_cmyk8`) and takes the
  conversion as a function.
- **The intent is Perceptual, as a stated approximation of Photoshop's view.** Photoshop's
  default conversion of a CMYK document to RGB is Adobe ACE, relative colorimetric with
  black-point compensation (read from the app by `tooling/oracle/photoshop/probes/cmyk-stacks.jsx`).
  moxcms has no BPC; relative colorimetric without it is 28 levels off on Coated FOGRA39 ink
  patches, perceptual is within 4 (mean 0.44) — as close as lcms2's own relcol + BPC. The
  replay `image-conformance/tests/it/psd_cmyk_photoshop.rs` holds those numbers. A profile whose
  perceptual table does not map black to the PCS black would break the approximation; real
  BPC is the fix when moxcms offers it.
- **The treatment is reported as what it was.** `DisplayTreatment` gained `CmykConverted` and
  `CmykUncalibrated` (wire codes 3 and 4); the CMYK JPEG path now reports the device-formula
  fallback instead of `Managed`, which retires that item of the Consequences above.
- **The working space after a CMYK open is RGB.** Layers are blended in RGB after conversion.
  Photoshop blends a CMYK document's inks, so a non-Normal blend, a file without real merged
  data, or a flatten that strays from the converted composite declines the layered open
  (`image-psd/src/layer_pixels.rs`, `image-engine/src/layers.rs` `cmyk_flatten_agrees`).

An RGB PSD's embedded profile is still not applied: doing so at `decode_psd` alone would make
the flattened open and the layered open (whose plates are not transformed) disagree.

## Amendment — 2026-10-24: one CMS, the engine's (WP1.3)

The seam stands (`CmsEngine`, `QcmsEngine` for the display lane, `MoxcmsEngine` for the print
lane, CPU at decode); the engines behind it are now the engine's. Under
[ADR 466](466-core-raster-crates-are-shared.md) and PM-0014 ("`paged-color` gains the
`image-cms` backends rather than a second colour crate"), `image-cms` is a thin adapter over
`paged_color::cms` (engine [ADR 1032](../../../../engine/core/docs/adr/1032-one-cms-with-intents-and-bpc.md)):

- **No backend code here.** `QcmsEngine` and `MoxcmsEngine` build a `paged_color::cms::Transform`
  on `Backend::Qcms` / `Backend::Moxcms`; the trait, `CompiledTransform`,
  `CompiledCmykTransform`, `GpuLut` and the interner are unchanged. `image-cms` depends on
  `paged-color` (feature `moxcms`) and no longer on qcms or moxcms directly. "Agreement with the
  page rests on the two qcms declarations staying equal" (Consequences above) is retired: it is
  one declaration.
- **Black-point compensation works on the print lane.** `paged_color::cms` implements Adobe's
  published BPC algorithm for the backends that lack it; `bpc: true` on `MoxcmsEngine` now
  compensates (`image-cms/tests/it/print_lane.rs`: within 0/255 of lcms2's BPC on a lifted-black
  display profile; `cmyk_lane.rs`: within the lane's 20/255 bound). On `QcmsEngine` it is still
  recorded and not honoured (qcms has no PCS endpoint to compute it with).
- **The CMYK ingest uses Photoshop's own default.** `InkTransform` converts relative
  colorimetric with BPC instead of approximating it with the perceptual table (amendment of
  2026-10-05). On the Photoshop replay (`image-conformance/tests/it/psd_cmyk_photoshop.rs`) the
  ink patches are now within max 1 / mean 0.06 levels of Photoshop's relcol + BPC view (were 4 /
  0.44), and the saturated cyan-green of `blend-modes` within 4 (was 23). Blending the
  converted layers in RGB stays as far from Photoshop's ink blending as before, a little further
  in the shadows (normal tiles 56 → 63 levels); the import gate's verdicts are unchanged.
- **The shipped wasm carries no C.** On wasm32 `paged-color` builds qcms and moxcms only; lcms2
  is in the native graph (the engine's native backend), which this crate never selects and which
  was already there as the oracle.

## Amendment — 2026-11-30: one CMM for both lanes

The engine has one colour management engine on every target (engine
[ADR 003](../../../../engine/core/docs/adr/003-lcms2-color.md), amendment of 2026-11-30): tintbox,
Little CMS 2.19 reimplemented in Rust, which converts to the C library's bytes. `paged_color::cms`
no longer has backends to choose from, and the seam has one engine behind it.

- **One engine.** `QcmsEngine` and `MoxcmsEngine` are gone; `TintboxEngine`
  (`image-cms/src/tintbox_engine.rs`) serves the display lane (`image-engine/src/display.rs`,
  perceptual) and the print lane (`image-engine/src/cmyk.rs`, relative colorimetric with BPC). The
  trait, its handles, `GpuLut` and the interner are unchanged; `compile_cmyk_to_rgba8` keeps its
  `Unsupported` default for an engine that does not ingest CMYK. The page, the image editor, native
  and the browser convert alike.
- **The display lane honours intents and BPC.** What qcms lacked (audit §A) the engine has; the
  display lane still asks for perceptual without BPC, and a v4 destination compensates under
  perceptual as Little CMS does.
- **The CMYK ingest evaluates the profile.** `TintboxEngine` converts a CMYK source through the
  profile's own tables for every pixel (Little CMS's `NOOPTIMIZE`), not through the 17⁴ device link
  Little CMS precalculates by default: through that grid the ink patches of the Photoshop replay
  were max 4 levels from Photoshop's view and the saturated cyan-green 23; evaluated, they are max
  1 / mean 0.09, and 2. Two means moved past the bounds recorded for moxcms (`normal-stack-16`
  0.318 against 0.3, `opaque-stack` 0.231 against 0.2) and were re-recorded with the evidence that
  they are Little CMS's values (`image-cms/tests/it/cmyk_lane.rs`, 0/255 from lcms2 with
  `NOOPTIMIZE`); the RGB-blend tiles moved by a level (normal-100 63 → 64, normal-50 55 → 56), the
  import gate's verdicts unchanged.
- **Every oracle bound is 0.** `parity.rs`, `print_lane.rs` and `cmyk_lane.rs` hold the engine to
  lcms2 at 0/255 (they were 3, 3 and 20/255 for qcms and moxcms); `prop_colour.rs`'s sRGB identity
  is exact over ten passes (qcms drifted two levels).
- **The written profiles keep their bytes.** The sRGB and "Gray Gamma 2.2" profiles a saved
  document embeds are the bytes moxcms wrote before (`paged_color::cms::srgb_icc`,
  `gray_gamma_2_2_icc`), so the PSDs Photoshop's readback recorded are written unchanged; the
  working sRGB of the ingest (`working_srgb_profile`) is the same sRGB, now the same bytes every
  time (moxcms stamped its creation date).
- **No C ships, none is a dependency.** lcms2 remains a dev-dependency, the tests' oracle.

## Related

- [ADR 003](../../../../engine/core/docs/adr/003-lcms2-color.md) — the engine's CMM: tintbox on every target (amendment of 2026-11-30; it was lcms2 native, qcms on wasm)
- [ADR 455](455-pixel-model.md) — the working space the kernels declare
- [ADR 315](https://github.com/paged-media/plugin-sdk/blob/main/docs/adr/315-isolation-contract.md) — the rule under which the plugin takes no dependency on core
- [Colour management at ingest](../design/colour-management-at-ingest.md) — the design note for the display transform
