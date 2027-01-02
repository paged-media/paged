# Architecture decision records

An ADR records one load-bearing decision that has already been made: what was decided, what
in the code shows it, and what it obliges other code to do. It is a record, not a proposal.
When the code stops matching a record, the body is left as it is and a dated amendment is
added at the end.

ADR numbers are unique across the paged-media repositories, so a number names the same
record wherever it is cited. New records in this repository use 450–499. Lower numbers
predate that scheme; this repository holds none of them, and the ones its code rests on
live in other repositories. Records 450–461 were written on 2026-10-02 from the code as it
stood, for decisions made earlier; their status says so.

| ADR | Title | Status |
|---|---|---|
| [450](450-gpu-only-kernels.md) | Kernels execute on the GPU only; the scalar twin is for tests | Accepted, recorded retroactively 2026-10-02 (amended 2026-10-23 by 465, 2026-10-25 by 467) |
| [451](451-one-kernel-definition.md) | One kernel definition feeds both lanes | Accepted, recorded retroactively 2026-10-02 |
| [452](452-kernel-abi.md) | The frozen shader kernel ABI (v1, amended to v1.1) | Accepted, recorded retroactively 2026-10-02 |
| [453](453-tolerance-not-golden-bytes.md) | GPU output is verified against the scalar reference by tolerance, never by golden bytes | Accepted, recorded retroactively 2026-10-02 (amended 2026-10-04) |
| [454](454-two-evaluation-engines.md) | Two evaluation engines over one kernel set | Accepted, recorded retroactively 2026-10-02 |
| [455](455-pixel-model.md) | The pixel model: explicit format, 16-bit float working tiles | Accepted, recorded retroactively 2026-10-02 (amended 2026-10-28 by 479) |
| [456](456-codecs.md) | Codecs are pure-Rust, permissively licensed adapters behind I/O-free traits | Accepted, recorded retroactively 2026-10-02 (amended 2026-10-24 by 466) |
| [457](457-colour-management.md) | Colour management: one seam, one engine for display and one for print | Accepted, recorded retroactively 2026-10-02 |
| [458](458-psd-preservation.md) | PSD is read and written by an own parser under a preservation rule | Accepted, recorded retroactively 2026-10-02 |
| [459](459-scene-layer-image-and-tiles.md) | Results reach the page as a retained scene-layer image plus a tile provider | Accepted, recorded retroactively 2026-10-02 |
| [460](460-document-is-not-the-store.md) | The document is not the store: edits live in the session and leave through save-back | Superseded by 462 (2026-10-04) |
| [461](461-clean-room-protocol.md) | The clean-room two-role protocol | Accepted, recorded retroactively 2026-10-02 |
| [462](462-sessions-persist-in-parts.md) | Raster sessions persist in container parts and bake into the frame | Accepted 2026-10-04 |
| [463](463-one-undo-list.md) | One undo list for pixels and the layer stack, reachable from the host | Accepted 2026-10-04 |
| [464](464-layers-at-their-own-bounds.md) | Layers live at their own bounds | Accepted 2026-10-05 |
| [465](465-cpu-twins-for-region-filters.md) | Where no GPU exists, a region filter runs on shipped CPU twins | Accepted 2026-10-23 (an exception to 450; amended 2026-10-23: a mask as data) |
| [466](466-core-raster-crates-are-shared.md) | The engine's raster crates are shared: the module's Rust may depend on them | Accepted 2026-10-24 (amends the isolation contract and 456); superseded in part 2026-11-01 (PM-0017: no isolation contract left) |
| [467](467-cpu-resample-for-headless-actions.md) | The CPU resample is a supported backend for headless and batch actions | Accepted 2026-10-25 (an exception to 450) |
| [468](468-the-module-reads-and-writes-through-paged-raster.md) | The module reads and writes every raster through `paged-raster` | Accepted 2026-10-25 (amends 456) |
| [469](469-patchmatch-retouching.md) | Retouching searches with multi-resolution PatchMatch; the vote is a kernel with a CPU twin | Accepted 2026-10-24 (amends 450 for that twin) |
| [470](470-selection-and-masking.md) | Selection and masking: a selection kernel, selections on the undo list, channels and paths in the session | Accepted 2026-10-24 (amends 463 and 465) |
| [471](471-brush-engine.md) | The brush engine: Brush Settings as a seeded dab planner over the one accumulator | Accepted 2026-10-24 |
| [472](472-layer-styles.md) | A layer style is a sequence of fold steps around the layer's pixels | Accepted 2026-10-25 (WP5.4) |
| [473](473-filter-families-and-galleries.md) | Filter families as kernels and recipes; the galleries are workspaces over one chain | Accepted 2026-10-25 |
| [474](474-type-layers.md) | A type layer's text lives in the image; the engine lays it out and the GPU warps it | Accepted 2026-10-27 |
| [475](475-the-image-workspace.md) | The image workspace: guides, count, notes and slices in the stack; rulers, guides and grid are the host's | Accepted 2026-10-28 |
| [476](476-vectors-inside-the-image.md) | Vectors inside the image: one path geometry, drawn by the vector-mask rasterizer, edited by draw's machines | Accepted 2026-10-28 (amends 470) |
| [477](477-history-and-presets.md) | Snapshots, a configurable journal and one Preset Manager in the image context | Accepted 2026-10-28 (WP5.9; amends 463) |
| [478](478-psd-write-depth.md) | The layered PSD save writes what it reads | Accepted 2026-10-28 (WP5.15) |
| [479](479-depth-and-colour-modes.md) | 16 bits end to end, colour modes as a projection, and the proof view | Accepted 2026-10-28 (WP5.13; amends 455) |
| [480](480-tiles-past-the-device-and-the-cpu-fold.md) | The fold tile by tile past the device's limits, and on the CPU without one | Accepted 2026-10-29 (WP5.13; amends 450, 454 and 465) |
| [481](481-n-channel-planes-and-the-ink-fold.md) | N-channel planes, the ink fold, and a converted document saved in its mode | Accepted 2026-10-29 (WP5.13; amends 455, 478 and 479; PixelFormat amendment 1) |
| [482](482-smart-objects-in-full.md) | A smart object is a source, a placement and its filters; the layer is their render | Accepted 2026-10-29 (WP5.14; amends 467 and 478) |
| [483](483-transform-and-warp-on-pixels.md) | Warps on pixels are backward maps from `paged-warp`, sampled by three kernels | Accepted 2026-10-30 (WP5.6; amends 467) |
| [484](484-float-documents-and-the-single-image-modes.md) | 32-bit float documents, Lab and Grayscale in their own numbers, and the single-image modes | Accepted 2026-10-30 (WP5.13; amends 455, 478, 479 and 481) |
| [485](485-ml-features.md) | ML features: Select Subject, Object Selection, matting, live Remove, generative fill and expand, neural filters | Accepted 2026-11-01 (WP8.2) |
| [486](486-ml-followups.md) | ML follow-ups: the contextual task bar, face-aware Liquify, reference images for Generative Fill | Accepted 2026-11-01 (WP8.2; completes 485) |
| [487](487-one-tool-set-and-saying-what-an-edit-changes.md) | One tool set; saying what an edit changes; a before/after split, draft and progress for filters; the pixels at 100 % | Accepted 2026-11-14 |
| [488](488-refused-gpu-work-is-never-a-picture.md) | GPU work the device refuses is never a picture, and every shader compiles in a real browser | Accepted 2026-12-23 (amends 450 and 480) |
| [489](489-the-session-says-what-it-holds.md) | What the session says about an image is what it holds: edits, pending adjustments, staged files, Cancel | Accepted 2026-12-23 (builds on 458 and 463) |
| [490](490-a-picture-goes-where-it-was-asked-to.md) | A picture goes where it was asked to (open, place, replace), and New image… | Accepted 2026-12-23 |
| [491](491-a-revision-stays-while-something-names-it.md) | A stored revision stays while something names it; history has a byte budget | Accepted 2026-12-23 (amends 462) |
| [492](492-an-export-keeps-the-layers-and-the-samples.md) | An export keeps the layers and the samples: layered PSD and TIFF from any stack, native depth, the own RGB profile | Accepted 2026-12-23 (amends 460, 468, 479) |
| [493](493-a-commit-keeps-the-print-intent.md) | A commit keeps the print intent: a CMYK picture is a CMYK TIFF in its frame, layer inks are stored, nothing edited writes nothing | Accepted 2026-12-23 (amends 462, 481) |
| [494](494-specialist-layers-stay-editable.md) | Type follows every canvas change but a perspective crop; a PSD text keeps what is not modelled; smart filters blend in any mode and their mask is painted | Accepted 2026-12-23 (amends 474, 482) |
| [495](495-adjustment-layers-computed-as-photoshop-does.md) | Color Balance, Selective Color, Gradient Map, a tinted Black & White, Brightness/Contrast and Photo Filter are computed as Photoshop does; a group's vector mask is drawn | Accepted 2026-12-24, amended 2026-12-25 (amends 478 and engine 1037) |
| [496](496-the-modules-engine-without-a-device.md) | The module's engine is a crate of its own (`image-engine`), builds without a GPU device, and holds the module's actions once, for the editor and every native host | Accepted 2026-12-30 |
| [497](497-the-object-model-is-the-engines.md) | The object model is the engine's: what an address reads and writes in a picture's layers is `image_engine::object`, every write composes the picture on the CPU in the same step, and what cannot be composed is refused | Accepted 2026-12-30 |
| [498](498-a-picture-is-a-document.md) | A picture is a document: a document kind makes, opens and saves pictures, straight into their pixels; the page follows the picture, the resolution is a step of the history | Accepted 2027-01-02 |

Decisions made in other repositories that this plugin's code rests on are listed in
[`../README.md`](../README.md).
