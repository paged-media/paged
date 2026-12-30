# Vendored crates

Crates the engine builds from a patched copy of a published release, wired
through `[patch.crates-io]` in `engine/core/Cargo.toml` (and repeated in
`fuzz/Cargo.toml`, which is its own workspace root, for the crates its targets
reach: not `blitz-dom` and `usvg-0.46`). A copy keeps upstream's
formatting and licence files; it is not a workspace member, so `cargo fmt
--all` and `cargo clippy --workspace` leave it alone. Each change to a copy is
a unified diff against the published crate, `<crate>.patch` in this directory.

## sqzer-rav1d

|             |                                                                 |
| ----------- | --------------------------------------------------------------- |
| Upstream    | <https://github.com/sqzer-dev/rav1d>, a build of rav1d's main   |
| Version     | 0.1.0 from crates.io                                            |
| `.crate`    | sha256 `675eb2751acb31481c926e230087fd69ce497d5a6f8887ec5ba1c653c09b7cbb` |
| Licence     | BSD-2-Clause (`sqzer-rav1d/COPYING`)                            |
| Patch       | `sqzer-rav1d.patch`                                             |
| Decision    | `docs/adr/1005-a-raster-is-read-by-paged-raster.md`, amendment of 2026-11-29 |

**Why.** A frame that fails to decode panicked: `rav1d_submit_frame`'s error
path unwrapped a frame header that `rav1d_decode_frame_exit` had already
taken. The wasm build aborts on a panic, so a damaged AVIF ended the engine
worker. The patch makes the error path return the decode error.

**What the copy leaves out.** The assembly (`src/arm`, `src/x86`,
`src/ext/x86`; 8 MB), which only the `asm` features build and the engine
turns off, and the files that are not part of the build: upstream's CI
configuration, `Cargo.lock`, `rust-toolchain.toml`, `.gitignore`,
`benchmark.py`, `retranspile.sh`, `gcovr.cfg` and cargo's `.cargo_vcs_info.json`.
Every other file is byte-identical to the published crate, except for the
patch. Do not turn an `asm` feature on against this copy.

**Refresh** (a new upstream release that still needs the patch):

```sh
curl -L https://static.crates.io/crates/sqzer-rav1d/sqzer-rav1d-<version>.crate | tar -xz -C "$TMPDIR"
rm -rf vendor/sqzer-rav1d && cp -R "$TMPDIR/sqzer-rav1d-<version>" vendor/sqzer-rav1d
(cd vendor/sqzer-rav1d && rm -rf src/arm src/x86 src/ext .github .gitlab-ci.yml \
   .gitignore .cargo_vcs_info.json Cargo.lock rust-toolchain.toml benchmark.py \
   retranspile.sh gcovr.cfg && patch -p1 < ../sqzer-rav1d.patch)
```

then update this table and re-lock both workspaces (`cargo metadata` in
`engine/core` and in `engine/core/fuzz`). Check a copy against its release
with `diff -r <unpacked crate> vendor/sqzer-rav1d`: only the files named above
and the patched lines may differ.

**Drop** (a release returns the error itself: `cargo test -p paged-raster
a_damaged` passes against it with the `[patch]` line removed): delete
`vendor/sqzer-rav1d`, `sqzer-rav1d.patch`, this section and the
`sqzer-rav1d` lines of both `[patch.crates-io]` tables, then re-lock.

## tintbox

|             |                                                                 |
| ----------- | --------------------------------------------------------------- |
| Upstream    | <https://github.com/RayVR/tintbox>, a pure-Rust reimplementation of Little CMS 2.19.1 |
| Version     | 0.5.0 from crates.io                                            |
| `.crate`    | sha256 `19d3b9ef45699a6c0e1a13529ddf9aadc23189d246846f8657cb1794f64cb82c` |
| Licence     | MIT (`tintbox/LICENSE`)                                         |
| Patch       | `tintbox.patch`                                                 |
| Decision    | `docs/adr/003-lcms2-color.md`, the note and the amendment of 2026-11-30 |

**Why.** tintbox is the engine's one colour management engine, on native and
wasm32 (paged-color, engine ADR 003); Little CMS itself is only the tests'
oracle. It converts to the same values as Little CMS 2.19, but the published
crate did it two to four times slower on 8-bit pixels and far slower on float
ones. The fork is that crate made fast without changing an 8-bit output value;
one float stage takes a cheaper cube root (the last item below), which moves a
float result by about 1e-16. What the patch changes:

- the n-D interpolators (`src/interp.rs`) read the shifted `Domain` of each
  level as a sub-slice instead of cloning the `InterpParams` (three heap
  allocations per pixel per level), and the 4-input kernel chooses the
  tetrahedron once for both K slices, as lcms2's `Eval4Inputs` does;
- the 16-bit tetrahedral kernels (`TetrahedralInterp16`, `PrelinEval8`) choose
  their case once per pixel, as the path from the cell's base node to its far
  corner, and then run every channel through one branch-free step, with one
  contiguous load per node for 1, 3 or 4 channels. The comment on `TetraPath`
  says why `Rest` is the same value;
- `PrelinEval16` without pre- or post-linearization curves calls the CLUT on
  the caller's buffers instead of two 128-sample scratch copies;
- `do_transform` runs the plain 8-bit chunky formats (1, 3 or 4 channels, no
  extra channels or flags) through an inlined unpack and pack, specialised by
  channel count, with lcms2's one-pixel cache (`CachedXFORM`); the device
  links lcms2 installs for them (`PrelinEval8`, the bare tetrahedral and
  4-input CLUT interpolators) run as kernels for the known channel counts
  (`Clut16`), resolved once per call; a one-channel 8-bit transform reads a
  256-entry table of its own outputs, built at construction by the same
  evaluation (`byte_table`);
- the batched evaluator's float path (`src/opt/batched.rs`, what
  `OptimizationStrategy::AccurateFast` runs, the same values as the
  unoptimised pipeline) reads its stages out once: tabulated curves, builtin
  parametric curves (the reversed type 4's breakpoint, a `pow` of the
  parameters alone, computed once: `reversed_4_disc`), the first stage's
  curves at the 256 values an 8-bit sample widens to, fixed-size matrices and
  CLUT kernels, and runs of tabulated curves and 16-bit CLUTs on 16-bit words
  (`FloatWordRun`; each such stage quantizes its input first, and the widening
  and quantizing between two of them is the identity on every word, checked
  when the run is built); plain float formats (`plain_float_channels`) unpack
  and pack inline; the scratch is sized to the pipeline's widest stage, not
  128 channels; a transform with a float end skips the 16-bit eval's tables;
- the float path's XYZ to Lab stage (`Xyz2LabFloat`, `xyz2lab_float`) takes
  the cube root of lcms2's `f(t)` with `f64::cbrt` instead of `powf(1.0 /
  3.0)`: a general `pow` is the costliest step of a float conversion on wasm32,
  and the root is within an ulp either way (owner decision of 2026-12-01). Only
  float transforms take that stage; the 8- and 16-bit evaluations and the
  optimiser's CLUTs keep `Stage::eval`, so every 8-bit byte is still lcms2's.

Every other file is byte-identical to the published crate, except for the
patch; the copy leaves out the crate's `Cargo.lock` and `.cargo_vcs_info.json`.
The crate's own unit tests need its unpublished `tintbox-oracle` and do not run
from a published copy. **What holds the patch:** paged-color's
`tests/tintbox_parity.rs` (part of every paged-color test run), tintbox
against lcms2 under every intent with and without BPC, optimised and exact,
dense and pseudo-random 8-bit input that must be the same bytes, float input
that must be within 1e-9, and the renderer's own transforms. Run it after every
change, in release, with more profiles than CI has where you have them
(`PAGED_TINTBOX_PROFILES`, a path list); the speed is `cargo run --release -p
paged-color --example cms_speed` (against lcms2 natively; a `wasm32-wasip1`
build runs under a WASI host).

**Change it:** edit `vendor/tintbox`, then write the patch again from the
published crate:

```sh
mkdir -p "$TMPDIR/tb" && rm -rf "$TMPDIR/tb/a" "$TMPDIR/tb/b"
curl -L https://static.crates.io/crates/tintbox/tintbox-0.5.0.crate | tar -xz -C "$TMPDIR/tb"
mv "$TMPDIR/tb/tintbox-0.5.0" "$TMPDIR/tb/a" && rm "$TMPDIR/tb/a/Cargo.lock" "$TMPDIR/tb/a/.cargo_vcs_info.json"
cp -R vendor/tintbox "$TMPDIR/tb/b"
(cd "$TMPDIR/tb" && diff -ruN a b) \
  | perl -ne 'next if /^diff /; s/^((?:---|\+\+\+) \S+)\t.*/$1/; print' > vendor/tintbox.patch
```

**Refresh** (a new upstream release): unpack it as above into
`vendor/tintbox` (without its `Cargo.lock` and `.cargo_vcs_info.json`), apply
the patch (`cd vendor/tintbox && patch -p1 < ../tintbox.patch`), resolve what
no longer applies, run the parity test, then update this table and re-lock
both workspaces (`cargo metadata` in `engine/core` and in `engine/core/fuzz`).
Check a copy against its release with `diff -r <unpacked crate> vendor/tintbox`:
only the two files named above and the patched lines may differ; applying
`tintbox.patch` to the unpacked crate must give the copy.

**Drop** (a release is as fast, with the same bytes): delete `vendor/tintbox`,
`tintbox.patch`, this section and the `tintbox` lines of both
`[patch.crates-io]` tables, then re-lock.

## vello_shaders

|             |                                                                 |
| ----------- | --------------------------------------------------------------- |
| Upstream    | <https://github.com/linebender/vello>, `vello_shaders`          |
| Version     | 0.12.1 from crates.io                                           |
| `.crate`    | sha256 `8fdaff6a2d0c6649be17a2a454ad38323f5e733c7c9a8ec43f857232d5cd6df8` |
| Licence     | Apache-2.0 OR MIT (`vello_shaders/LICENSE-APACHE`, `LICENSE-MIT`) |
| Patch       | `vello_shaders.patch`                                           |
| Decision    | `docs/adr/209-a-picture-is-sampled-in-image-space.md`           |

**Why.** An image is sampled in image space and its atlas offset is added to
the integer texel index, so where Vello's persistent image atlas places a
picture cannot change its pixels. Upstream adds the offset to the f32 sample
position before taking `fract`, which drops fraction bits as the offset grows.

**What the copy leaves out.** `Cargo.lock` and cargo's `.cargo_vcs_info.json`.
Every other file is byte-identical to the published crate, except for the
patch, which changes `shader/fine.wgsl` only.

**Refresh** (a new upstream release that still needs the patch):

```sh
curl -L https://static.crates.io/crates/vello_shaders/vello_shaders-<version>.crate | tar -xz -C "$TMPDIR"
rm -rf vendor/vello_shaders && cp -R "$TMPDIR/vello_shaders-<version>" vendor/vello_shaders
(cd vendor/vello_shaders && rm -f .cargo_vcs_info.json Cargo.lock && patch -p1 < ../vello_shaders.patch)
```

then update this table and re-lock. Check the copy against its release with
`diff -r <unpacked crate> vendor/vello_shaders`.

**Drop** (a vello_shaders release samples in image space): the comment on its
`[patch.crates-io]` line in `engine/core/Cargo.toml` says how.

## flo_curves

|             |                                                                 |
| ----------- | --------------------------------------------------------------- |
| Upstream    | <https://github.com/Logicalshift/flo_curves>                    |
| Version     | 0.8.1 from crates.io, with upstream's later changes up to the fork point |
| `.crate`    | sha256 `5937462c05a3c43fecd2b0402b995b92888a35cc7dd6ca39306094c9b60a32fd` (the published 0.8.1) |
| Licence     | Apache-2.0 (`flo_curves/LICENSE`)                              |
| Patch       | `flo_curves.patch`                                              |
| Decision    | engine `Cargo.toml`, the C-21 comment on its `[patch.crates-io]` line |

**Why.** Two comparators in the path algebra were not total orders, so
`sort_by` panicked on some inputs and the wasm worker aborted (`panic = abort`):
the point order of `GraphPath::exterior_paths()` (every boolean ends there) and
the collision order of `ray_collisions()` (every path offset). Upstream PR:
Logicalshift/flo_curves#33.

**What the copy is.** The tree of the fork that carried the two fixes (revision
`b351df8`, previously a git dependency), packaged as `cargo package` packages
it: its `include` list, the bench targets dropped. Against the published 0.8.1
the patch therefore holds upstream's changes after that release as well as the
two fixes (six files under `src/bezier/` and `THANKS.md`); the manifest is
the release's. Cargo's `.cargo_vcs_info.json` and `Cargo.lock` are left out. Three files
also drop their `use std::f64;`, through which `f64::EPSILON` and its siblings named the
deprecated module constants (the same values), and one unused function is allowed: a path
dependency's warnings are not capped as a git one's were, and CI builds with `-D warnings`.

**Refresh** (a new upstream release that still needs the fixes): unpack the
release, re-apply what of `flo_curves.patch` it lacks, regenerate the patch
with `diff -ruN <unpacked release> vendor/flo_curves`, update this table, and
re-lock both workspaces.

**Drop** (a release carries both fixes): delete `vendor/flo_curves`,
`flo_curves.patch`, this section and the `flo_curves` lines of both
`[patch.crates-io]` tables, raise the version pin, then re-lock.

## hayro-interpret

|             |                                                                 |
| ----------- | --------------------------------------------------------------- |
| Upstream    | <https://github.com/LaurenzV/hayro>, `hayro-interpret`          |
| Version     | 0.10.0 from crates.io                                            |
| `.crate`    | sha256 `dfbe7770c59913e595be4ac3b3b05b1330d3dd9a36506f79aa38f6d42bf87d5b` |
| Licence     | Apache-2.0 OR MIT (`hayro-interpret/LICENSE-APACHE`, `LICENSE-MIT`); the profile names its own in `hayro-interpret/assets` |
| Patch       | `hayro-interpret.patch`                                         |
| Decision    | `docs/adr/154-a-placed-pdf-is-drawn-from-its-own-operations.md`, the amendment of 2026-12-25 |

**Why.** A colour hands out its components but not which space they are in, so
black text in a placed PDF would print in four inks. The patch adds two
methods, `ColorSpace::is_device_cmyk` and `ColorSpace::is_device_gray`. A run
of glyphs does not say which font it is set in when the file does not embed it
(Arial and Helvetica are drawn with one substitute); `GlyphRun::font` gives the
font's dictionary, by which the PDF reader names it (publish ADR 661).
A profile's colours are computed in floating point (`color/icc.rs`): the
fixed-point arithmetic differs between processors and WebAssembly, and a
converted colour is stored in the document (engine ADR 1542, point 8).

**What the copy leaves out.** The examples, `Cargo.lock` and cargo's
`.cargo_vcs_info.json`. Every other file is byte-identical to the published
crate, except for the patch.

**Drop** when a release says which space a colour is in and which font a run
is set in, and converts colours the same everywhere: delete
`vendor/hayro-interpret`, `hayro-interpret.patch`, this section and the
`hayro-interpret` lines of both `[patch.crates-io]` tables, then re-lock.

## usvg

|             |                                                                 |
| ----------- | --------------------------------------------------------------- |
| Upstream    | <https://github.com/linebender/resvg>, `crates/usvg`            |
| Version     | 0.51.0 from crates.io                                           |
| `.crate`    | sha256 `df9fda038c83cfdaa2e872e0ca3256df6e5c31961285e316e642520c66d72074` |
| Licence     | Apache-2.0 OR MIT (`usvg/LICENSE-APACHE`, `LICENSE-MIT`)        |
| Patch       | `usvg.patch`: the sources of upstream's `659a3ca72` (linebender/resvg#1330), unchanged, and two `allow(dead_code)` |
| Decision    | `docs/adr/1031-svg-in-and-out-through-paged-svg.md`, the amendment of 2026-12-28 |

**Why.** A pattern, mask or filter region given relative to its shape was
multiplied out and unwrapped, so a region past the f32 range panicked. The
wasm build aborts on a panic, so one such SVG ended the engine worker. With
the patch the paint, mask or filter is skipped.
The two `allow`s are for code only the `text` feature uses: a path
dependency's warnings are not capped, and CI builds with `-D warnings`.

**What the copy leaves out.** `Cargo.lock` and cargo's `.cargo_vcs_info.json`.
Every other file is byte-identical to the published crate, except for the
patch.

**Drop** with the first usvg release after 0.51.0 that has #1330: delete
`vendor/usvg`, `usvg.patch`, this section and the `usvg` lines of both
`[patch.crates-io]` tables, then re-lock. The `svg_import-*-bbox-*` files in
`fuzz/regressions` hold the release to it.

## blitz-dom

|             |                                                                 |
| ----------- | --------------------------------------------------------------- |
| Upstream    | <https://github.com/dioxuslabs/blitz>, `packages/blitz-dom`     |
| Version     | 0.3.0-alpha.6 from crates.io, web-render's pin                  |
| `.crate`    | sha256 `f0992bd73891039d327374ae9f9148477cd23c898ef33b0930229c06cd077b20` |
| Licence     | MIT OR Apache-2.0 (its `Cargo.toml`; the crate carries no licence file) |
| Patch       | `blitz-dom.patch`: the `image` requirement, `=0.25.6` as `0.25` |
| Decision    | `docs/adr/PM-0017-*`, the amendment of 2026-12-30               |

**Why.** Cargo holds one 0.25 of `image` in a lock. With the published
requirement, web-render in this workspace would take the engine's `image` from
0.25.10 back to 0.25.6 (and `gif` and `imagesize` with it), and with it the
decoders of every module; so web-render was a workspace of its own and nothing
native could be built with it. blitz-dom uses `image` to decode a picture to
RGBA, which every 0.25 does the same way.

**What the copy leaves out.** `Cargo.lock` and cargo's `.cargo_vcs_info.json`.
Every other file is byte-identical to the published crate, except for the
patch.

**Refresh** (the Blitz pin moves): unpack the release into `vendor/blitz-dom`
without those two files, apply the patch, move the pins in web-render's
`Cargo.toml` and `ENGINE_PIN`, update this table, re-lock, and run
web-render's tests, which hold the layout to the recorded Chrome one.

**Drop** when a Blitz release takes any `image` 0.25: delete
`vendor/blitz-dom`, `blitz-dom.patch`, this section, its `[patch.crates-io]`
line and its `exclude` entry, then re-lock.

## usvg-0.46

|             |                                                                 |
| ----------- | --------------------------------------------------------------- |
| Upstream    | <https://github.com/linebender/resvg>, `crates/usvg`            |
| Version     | 0.46.0 from crates.io, the version `blitz-dom` 0.3.0-alpha.6 needs |
| `.crate`    | sha256 `e419dff010bb12512b0ae9e3d2f318dfbdf0167fde7eb05465134d4e8756076f` |
| Licence     | Apache-2.0 OR MIT (`usvg-0.46/LICENSE-APACHE`, `LICENSE-MIT`)   |
| Patch       | `usvg-0.46.patch`: linebender/resvg#1330, carried over to 0.46.0 |
| Decision    | `modules/web/docs/adr/401-layout-engine-pinned.md`, the amendment of 2026-12-28 |

**Why.** The panic described under `usvg`, for an SVG in a web frame, inline
or as a picture. Upstream's change covers four calls; 0.46.0 has two more, for
the region of a filter primitive, and the patch covers them the same way. The
engine draws its own SVG with 0.51.0, which Blitz cannot take, so both are
here.

**What the copy leaves out.** `Cargo.lock` and cargo's own marker files.
Every other file is byte-identical to the published crate, except for the
patch.

**Drop** when Blitz moves to a usvg release with #1330: delete
`vendor/usvg-0.46`, `usvg-0.46.patch`, this section, its `[patch.crates-io]`
line and its `exclude` entry, then re-lock. web-render's
`tests/svg_regions.rs` holds the release to it.
