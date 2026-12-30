# ADR 450 — Kernels execute on the GPU only; the scalar twin is for tests

- **Status:** Accepted. Recorded retroactively on 2026-10-02 from the code at `f7d21e5`.
- **Scope:** `image-kernels`, `image-gpu`, `image-js`, `image-conformance`, and the dependency guard in `.github/workflows/ci.yml`

## Context

A kernel is a pixel operation with a registry id (`math.add`, `conv.gaussian_h`,
`compose.multiply`). `image-kernels` holds the definitions and states that "WGSL is the
implementation" (`image-kernels/src/lib.rs:19`). Some kernels also have a scalar Rust
version, which the test crate uses to compute expected values
([ADR 451](451-one-kernel-definition.md), [ADR 453](453-tolerance-not-golden-bytes.md)).

The Rust version could become a fallback that ships when no GPU is present. The hard rules exclude that: "No CPU kernel path ships."
(`CLAUDE.md:65`). The rule cites the original design spec, published in part as [`concept.md`](../concept.md). The repository does not record why.

## Decision

Every registered kernel runs as a WGSL compute shader through `wgpu`, in `image-gpu`. No
Rust implementation of a kernel is compiled into the shipped wasm, and a missing GPU is
reported as an error.

- The generated scalar twins and their helper module compile only under the cargo feature
  `reference` of `image-kernels`, which only `image-conformance` enables. Handwritten
  references live in `image-conformance` itself. No other crate depends on that crate.
- `init_gpu` rejects when the realm has no `navigator.gpu`. A call that needs a dispatch
  and finds no device returns an error; the layer composite does the same.
- CI runs `cargo tree -p image-js --target wasm32-unknown-unknown` and fails when the
  output names `image-conformance` or `proptest`.
- The rule is about kernels. Other pixel work runs on the CPU: codec decode and encode, PSD parse and write, the
  colour transforms applied at ingest, selection and brush coverage, histogram and statistics, the 2× box downsample
  of the mip pyramid, the curves lookup table, the Jacobi solve behind the healing brush, and content-aware fill.
  Each site says so in a comment, except PSD parse and write, which the hard rules name (`CLAUDE.md:68-70`).

## Evidence

- `image-gpu/src/lib.rs:19-22` — the crate describes itself as the only execution layer
- `image-kernels/Cargo.toml:14-19`, `image-conformance/Cargo.toml:13-18` — the `reference`
  feature and the one dependency that turns it on
- `image-kernels/src/lib.rs:33-34`, `image-kernels/src/family.rs:104-119` — the reference
  helper module and the scalar twin exist only under that feature
- `image-js/src/lib.rs:158-176`, `image-js/src/lib.rs:500-505` — `init_gpu` rejects without
  WebGPU; the adjust runner errors without a device
- `image-engine/src/layers.rs:1393-1399` — the layer composite refuses instead of blending on
  the CPU
- `.github/workflows/ci.yml:78-88` — the guard on the wasm32 dependency tree
- `image-engine/src/ingest.rs:1123-1133`, `image-engine/src/mip.rs:27-32`,
  `image-engine/src/heal.rs:56-66`, `image-js/src/lib.rs:1631-1639` — four CPU pixel passes,
  each with its stated reason
- `CLAUDE.md:64-70` — the rule, and the work it names as staying on the CPU

## Alternatives considered

A CPU fallback for kernels is named and refused where it would have been used: the ingest
module says "(an absent adapter is an honest error)" (`image-engine/src/ingest.rs:29`).

For the healing brush the opposite choice was weighed. A GPU version of the Jacobi
iteration would need one dispatch per sweep, "hundreds of round-trips per dab"
(`image-engine/src/heal.rs:60`), so the solve stays on the CPU and its result is applied by the
registered kernel `math.add`.

## Consequences

Without WebGPU the plugin still decodes, shows the unadjusted image, composites a stack of
one plain layer, computes histograms and saves. Everything that dispatches a kernel is
unavailable, and the session reports that state to the panel
(`glue/src/session.ts:869-872`). The manifest declares `capabilities.gpu` with
`"realm": "bundle"` (`glue/manifest.json:27-29`); the device is created by the plugin's own
wasm.

The line between a kernel and CPU preparation is drawn by a comment at each site, not by a
type or a test. The CI guard looks for two crate names in a dependency tree; it does not
detect a CPU pixel loop written into a production crate.

Three CPU passes are described in the code as interim: the curves stage, the reductions in `image-gpu/src/reduce.rs` and the mip
pyramid each name a GPU version as future work. The curves comment, "no GPU LUT kernel exists yet" (`image-engine/src/ingest.rs:1124`),
is out of date: a table kernel, `adjust.lut1d`, is registered (`image-kernels/src/families/adjust.rs:1602-1614`), but nothing in
`image-js` dispatches it and the adjustment chain still applies the curve with a CPU lookup.

Comments contradict the CI setup. `image-gpu/src/lib.rs:21`, `image-gpu/src/device.rs:20-21`
and `image-conformance/src/device.rs:20-21` speak of a software adapter in CI.
`.github/workflows/ci.yml:55-59` states that the runner has no adapter and that the GPU
tests skip, so CI does not execute any kernel. `image-kernels/Cargo.toml:17` calls the
enabling dependency a dev-dependency; it is a normal dependency of the test crate.

## Related

- [ADR 451](451-one-kernel-definition.md) — where the scalar twin comes from
- [ADR 453](453-tolerance-not-golden-bytes.md) — what the scalar twin is used for
- [ADR 308](https://github.com/paged-media/plugin-sdk/blob/main/docs/adr/308-plugin-wasm.md) — how the wasm that creates the device is loaded

## Amendment — 2026-10-23

One exception, recorded in [ADR 465](465-cpu-twins-for-region-filters.md): the scalar twins of
the nineteen kernels the adjustment chain dispatches ship as a CPU path, used only where no GPU
device exists, so that a filter on a region of a layer runs in the Node CLI and the SDK's
headless host. The statements above change as follows; everything else stands.

- "No Rust implementation of a kernel is compiled into the shipped wasm" no longer holds for
  those nineteen. Their twins compile under a new `image-kernels` feature, `cpu`, which
  `image-js` turns on (`image-kernels/src/cpu.rs`). The `reference` feature stays test-only and
  is still enabled only by `image-conformance`.
- "A missing GPU is reported as an error" still holds for every call except the region filter
  (`filter_region_rgba8`, reached through the object model's layer `filter` row and the typed
  command `filterRegion`). It uses the GPU whenever `init_gpu` succeeded, and the CPU twins
  otherwise. An adjustment preview, an Apply, the layer fold and every other kernel still return
  an error without a device.
- The twins are held to each kernel's declared `gpu_tolerance` against the test-only reference
  in every lane, and against the shader on the GPU lanes
  (`image-conformance/tests/it/cpu_twins.rs`).
- The CI guard still fails when `image-js`'s wasm32 tree names `image-conformance` or
  `proptest`, and a second guard fails when that tree turns on `image-kernels`'s `reference`
  feature (`.github/workflows/image-ci.yml`; the file named in the scope above is now this one).

## Amendment — 2026-10-25

[ADR 467](467-cpu-resample-for-headless-actions.md) adds a second exception: a CPU resample
(the engine crate `paged-resample`, separable Lanczos-3 / bilinear and a bilinear
rotate-and-crop) ships behind the wasm exports `resize_image_cpu` and
`straighten_crop_image_cpu`, the backend of the module's headless and batch actions (resize,
fit, a straightened crop). It is not a kernel twin: it runs in every realm, with or without a
device, and is held to the GPU resample kernels within one 8-bit level on opaque pixels on the
GPU lanes. `resize_image`, `straighten_crop_image` at a non-zero angle and every resample kernel
still return an error without a device.
