# Vendored crates

Crates the engine builds from a patched copy of a published release, wired
through `[patch.crates-io]` in `engine/core/Cargo.toml` (and repeated in
`fuzz/Cargo.toml`, which is its own workspace root). A copy keeps upstream's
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
| Decision    | `docs/adr/003-lcms2-color.md`, the note of 2026-11-30           |

**Why.** tintbox is to replace lcms2 as the one CMS of native and wasm32
(paged-color's `tintbox` feature, `cms::Backend::Tintbox`). It converts 8-bit
samples to the same bytes as lcms2, but the published crate did it two to four
times slower. The fork is that crate made fast without changing an output
byte. What the patch changes:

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
  channel count, with lcms2's one-pixel cache (`CachedXFORM`).

Every other file is byte-identical to the published crate, except for the
patch; the copy leaves out the crate's `Cargo.lock` and `.cargo_vcs_info.json`.
The crate's own unit tests need its unpublished `tintbox-oracle` and do not run
from a published copy. **What holds the patch:** paged-color's
`tests/tintbox_parity.rs` (CI: core-ci's `tintbox parity` step), tintbox
against lcms2 under every intent with and without BPC, dense 8-bit grids that
must be the same bytes. Run it after every change, with more profiles than CI
has where you have them (`PAGED_TINTBOX_PROFILES`, a path list); the speed is
`cargo run --release -p paged-color --features tintbox,moxcms --example
cms_speed`.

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
only the two files named above and the patched lines may differ.

**Drop** (a release is as fast, with the same bytes): delete `vendor/tintbox`,
`tintbox.patch`, this section and the `tintbox` lines of both
`[patch.crates-io]` tables, then re-lock.

## vello_shaders

vello_shaders 0.11.0 with one change to `shader/fine.wgsl` (an image is sampled
in image space; `docs/adr/209-a-picture-is-sampled-in-image-space.md`). The
comment on its `[patch.crates-io]` line in `engine/core/Cargo.toml` says when
to remove it. It predates the patch-file rule and has no `.patch` here yet.
