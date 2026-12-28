# Vendored crates

Crates web-render builds from a patched copy of a published release, wired
through `[patch.crates-io]` in `Cargo.toml`. The rules are those of the
engine's copies (`engine/core/vendor/README.md`); this crate is its own Cargo
workspace, and Blitz holds it at an older usvg than the engine's, so the copy
is its own too.

## usvg

|             |                                                                 |
| ----------- | --------------------------------------------------------------- |
| Upstream    | <https://github.com/linebender/resvg>, `crates/usvg`            |
| Version     | 0.46.0 from crates.io, the version `blitz-dom` 0.3.0-alpha.6 needs |
| `.crate`    | sha256 `e419dff010bb12512b0ae9e3d2f318dfbdf0167fde7eb05465134d4e8756076f` |
| Licence     | Apache-2.0 OR MIT (`usvg/LICENSE-APACHE`, `LICENSE-MIT`)        |
| Patch       | `usvg.patch`: linebender/resvg#1330, carried over to 0.46.0     |
| Decision    | `modules/web/docs/adr/401-layout-engine-pinned.md`, the amendment of 2026-12-28 |

**Why.** A pattern, mask or filter region given relative to its shape was
multiplied out and unwrapped, so a region past the f32 range panicked. The
wasm build aborts on a panic, so one such SVG in a web frame, inline or as a
picture, ended the web renderer. With the patch the paint, mask or filter is
skipped. Upstream's change covers four calls; 0.46.0 has two more, for the
region of a filter primitive, and the patch covers them the same way.

**What the copy leaves out.** `Cargo.lock` and cargo's own marker files.
Every other file is byte-identical to the published crate, except for the
patch.

**Drop** when Blitz moves to a usvg release with #1330: delete `vendor/usvg`,
`usvg.patch`, this section and the `[patch.crates-io]` line, then re-lock.
`tests/svg_regions.rs` holds the release to it.
