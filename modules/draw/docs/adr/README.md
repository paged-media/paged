# Architecture decision records

An ADR records one load-bearing decision that has already been made: what was decided, what
in the code shows it, and what it obliges other code to do. It is a record, not a proposal.
When the code stops matching a record, the body is left as it is and a dated amendment is
added at the end.

ADR numbers are unique across the paged-media repositories, so a number names the same
record wherever it is cited. New records in this repository use 350–399. Lower numbers
belong to other repositories or predate that scheme; none of them lives here. Records
350–357 were written on 2026-10-02 from the code as it stood, for decisions made earlier;
their status says so.

| ADR | Title | Status |
|---|---|---|
| [350](350-three-typescript-layers.md) | Three TypeScript layers: geometry, host-agnostic tool machines, host-bound bundle | Accepted, recorded retroactively 2026-10-02 |
| [351](351-shapes-are-native-page-items.md) | Drawn shapes are native page items; the plugin owns no content type | Accepted, recorded retroactively 2026-10-02 |
| [352](352-basic-operations-belong-to-the-host.md) | Basic object operations belong to the host | Accepted, recorded retroactively 2026-10-02 |
| [353](353-path-algebra-runs-in-the-engine.md) | Path algebra that changes a document path runs in the engine | Accepted, recorded retroactively 2026-10-02 |
| [354](354-multi-paint-bakes-to-a-group.md) | A multi-paint appearance bakes to a group of single-paint items | Accepted, recorded retroactively 2026-10-02 (partially superseded 2026-10-24 by 361; the metadata lane since 367) |
| [355](355-libraries-in-container-parts.md) | Document-level libraries and recipes live in container parts | Accepted, recorded retroactively 2026-10-02 |
| [356](356-live-constructs-are-recipes.md) | Live constructs are a stored recipe plus artwork that can be regenerated | Accepted, recorded retroactively 2026-10-02 (partially superseded 2026-10-24 by 361) |
| [357](357-image-trace-rust-lane.md) | Image Trace is the one Rust lane | Accepted, recorded retroactively 2026-10-02 |
| [358](358-one-snapper-the-engine-resolves.md) | One snapper for the point-placing tools; the engine resolves | Accepted 2026-10-19 |
| [359](359-the-host-owns-the-pencil.md) | The host owns the Pencil; it runs this repo's PencilMachine | Accepted 2026-10-19 |
| [360](360-records-name-no-minted-ids.md) | A bake or trace record names no id its own batch mints | Accepted 2026-10-20 |
| [361](361-visual-live-constructs-move-to-the-engine.md) | Visual live constructs move to the engine; recipes remain for generators | Accepted 2026-10-24 (partially supersedes 354, 356) |
| [362](362-retrace-recolour-blend-matching.md) | A trace keeps its options and re-traces in one step; blends match structure; recolouring re-points | Accepted 2026-10-24 |
| [363](363-distortion-tools.md) | The distortion tools rewrite paths; their maths is pure warp geometry; the grid is a view setting | Accepted 2026-10-24 |
| [364](364-interchange-rides-the-engines-doors.md) | Interchange rides the engine's doors: one SVG reader and writer, DXF through SVG, AI and EPS through the host | Accepted 2026-10-28 (amends 357) |
| [365](365-live-symbols-on-the-engine-node.md) | Live symbols run on the engine's instance node; the Symbolism tools change what an instance carries | Accepted 2026-10-29 |
| [366](366-brushes-and-width-are-live-stroke-styles.md) | Brushes and width points are live stroke styles: the Width tool, the Paintbrush's live result and the Brushes panel write the engine's entries | Accepted 2026-10-31 |
| [367](367-envelopes-and-graphic-styles-on-native-appearance.md) | Draw's appearance runs on the engine: the host panel, envelopes as stack entries, graphic styles on native appearance | Accepted 2026-10-31 (amends 354, 355) |
| [368](368-pattern-options-save-an-engine-pattern-swatch.md) | Pattern Options save an engine pattern swatch; the tile field stays as pattern artwork | Accepted 2026-10-29 |
| [369](369-text-to-vector-and-generative-recolor.md) | Text to vector and Generative recolor ride the host's agent and ML doors | Accepted 2026-11-01 |
| [370](370-vector-editing-with-feedback.md) | Vector editing with feedback: the Pen's named states, a precision magnifier, point-level controls, shape suggestions, and saying what a path operation takes | Accepted 2026-11-14; amended 2026-11-14 (the Pathfinder previews its result through the engine's dry run) |
| [371](371-live-paint-lists-regions-and-shows-gaps.md) | Live paint lists its regions (All, Filled, Empty) and shows the gap an edit opened; an opened region loses its fill at the next update | Accepted 2026-12-18 (amends 356) |
| [372](372-an-importer-that-returns-has-imported.md) | An importer that returns has imported: refusals reach the host | Accepted 2026-12-23 |
| [373](373-outlines-take-all-of-the-text-or-none.md) | Create Outlines takes all of the text or none | Accepted 2026-12-23 |
| [374](374-recolor-changes-colours-and-nothing-else.md) | Recolor changes colours and nothing else; a spot keeps its plate | Accepted 2026-12-23 |
| [375](375-a-recipe-is-part-of-the-step-that-draws-it.md) | A recipe is part of the step that draws it; a library this version cannot read is left alone | Accepted 2026-12-23 (amends 355) |
| [376](376-a-copy-or-a-piece-keeps-the-whole-look.md) | A copy or a piece keeps the whole look; what cannot be copied is named first | Accepted 2026-12-23 |
| [377](377-an-edited-trace-is-replaced-only-on-request.md) | An edited trace is replaced only on request; a crop is traced at its own resolution | Accepted 2026-12-23 |
| [378](378-live-paint-paints-edges-and-asks.md) | Live Paint paints edges, closes gaps and asks about split or joined regions | Accepted 2026-12-23 |
| [379](379-a-command-is-an-engine-operation.md) | A command that changes the document is an engine operation; this module keeps gestures, handles and panels | Accepted 2026-12-30 |
| [380](380-recipes-are-made-and-updated-by-the-engine.md) | Repeats, patterns, blends and objects on a path are made, updated and released by the engine | Accepted 2026-12-30 |
| [381](381-live-paint-over-the-engine.md) | Live paint, envelopes and perspective send the engine's operations and read its lookups | Accepted 2026-12-30 |
| [382](382-shapes-brushes-styles-and-colour-over-the-engine.md) | Shapes, brushes, distortion, symbols, graphic styles and recolouring send the engine's operations | Accepted 2026-12-30 |
| [383](383-image-trace-and-brushes-over-the-engine.md) | Image Trace, brushes and width profiles send the engine's operations; the worker stays for the time tracing takes | Accepted 2026-12-30 |
| [384](384-drawing-without-the-editor.md) | The module's typed commands and objects are answered natively, without an editor | Accepted 2026-12-30 |
| [385](385-a-drawing-is-a-document.md) | A drawing is a document whose pages are its artboards: what New asks, which files open as one, and what is no drawing | Accepted 2027-01-02 |

Decisions made in other repositories that this plugin's code rests on are listed in
[`../README.md`](../README.md).
