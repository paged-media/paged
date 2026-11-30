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

## vello_shaders

|             |                                                                 |
| ----------- | --------------------------------------------------------------- |
| Upstream    | <https://github.com/linebender/vello>, `vello_shaders`          |
| Version     | 0.11.0 from crates.io                                           |
| `.crate`    | sha256 `2e653222cee49f2571729c3e4b0fa99bc4f826c6bb9487dbb88b825d552b3a27` |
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
