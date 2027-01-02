# Architecture decision records

An ADR records one load-bearing decision that has already been made: what was decided, what
in the code shows it, and what it obliges other code to do. It is a record, not a proposal.
When the code stops matching a record, the body is left as it is and a dated amendment is
added at the end.

ADR numbers are unique across the paged-media repositories, so a number names the same
record wherever it is cited. New records in this repository use 400–449. Records 011 and 020
predate that scheme and keep their numbers. Records 400–408 were written on 2026-10-02 from
the code as it stood, for decisions made earlier; their status says so.

| ADR | Title | Status |
|---|---|---|
| [011](011-web-rendering-fork-defer-to-scenelayer.md) | paged.web rendering: freeze the source lane for v1, lower via SceneLayer when rendering lands | Accepted (amended 2026-10-02 and 2026-11-01: the isolation argument is retired, PM-0017) |
| [020](020-paged-web-native-engine-defer-frame-threading.md) | paged-web native engine: defer the fork; extend the SceneLayer lane for frame threading | Accepted (amended 2026-10-02) |
| [400](400-pure-lowering-and-capture-layer.md) | The renderer splits a pure lowering from an opt-in capture layer | Accepted, recorded retroactively 2026-10-02 |
| [401](401-layout-engine-pinned.md) | The layout engine is pinned exactly and used for style, layout and paint capture only | Accepted, recorded retroactively 2026-10-02 |
| [402](402-text-crosses-as-strings.md) | Text crosses to the page as plain strings; the engine repaints it | Accepted, recorded retroactively 2026-10-02 |
| [403](403-json-wasm-boundary.md) | The Rust/JS boundary is two string-in, JSON-out functions | Accepted, recorded retroactively 2026-10-02 |
| [404](404-fragmentation-by-relayout.md) | A flow is fragmented by laying out the remainder again | Accepted, recorded retroactively 2026-10-02 |
| [405](405-flow-chain-is-plugin-data.md) | The frame chain of a web flow is plugin data on the source frame | Accepted, recorded retroactively 2026-10-02 |
| [406](406-web-frame-and-source-storage.md) | A web frame is an ordinary rectangle claimed by metadata; its source lives in a container part | Accepted, recorded retroactively 2026-10-02; storage superseded by 409 |
| [407](407-baking-flattens-to-native-items.md) | Baking flattens a web frame into native page items; the plugin contributes no exporter | Accepted, recorded retroactively 2026-10-02; extended by 415 |
| [408](408-no-page-javascript.md) | Page JavaScript never executes; templating is a closed pass | Accepted, recorded retroactively 2026-10-02 |
| [409](409-label-is-the-truth-large-sources-by-pointer.md) | The label names the live source; a large source is a content-addressed part behind a pointer | Accepted 2026-10-05 |
| [410](410-unreachable-source-parts-dropped-on-save.md) | Source parts no label or undo step can reach are dropped on save | Accepted 2026-10-05 |
| [411](411-faces-and-resources-from-the-document.md) | A render takes its faces and resources from the document, never the network | Accepted 2026-10-05; amended by 414 |
| [412](412-a-frame-is-a-page-box.md) | A frame is a page box; fragmentation rules are read from the source CSS | Accepted 2026-10-05 |
| [413](413-object-model-and-document-values-in-the-document-label.md) | Web frames, bound values and CSS variables are objects; document values live in the document label | Accepted 2026-10-06; amended 2026-12-18 (a source draft is reconciled before it is saved) |
| [414](414-baked-faces-are-kept-with-the-document.md) | The faces a bake gives the document are kept with it and given back on open | Accepted 2026-10-15 |
| [415](415-css-effects-map-onto-native-items.md) | An element's CSS effects travel beside the layer as groups and map onto native items | Accepted 2026-10-28 |
| [416](416-source-and-render-inspected-together.md) | Source and render inspected together: an element's place, rules, size and notes; the browser preview named as such; sample data beside the source | Accepted 2026-11-14 |
| [417](417-the-web-frame-has-a-control-bar.md) | The web frame has a control bar: the draft's standing, Save to document (the panel's save, asked for), missing fonts and Back to frame, which keeps the draft | Accepted 2026-12-18 |
| [418](418-one-source-model-and-bake-in-rust.md) | The source model and the bake are in Rust: the editor asks a small wasm, a host without an editor uses `web-file` | Accepted 2026-12-30 |
| [419](419-html-files-open-and-place-everywhere.md) | An HTML file opens as a document and is placed in a frame on every surface, with the files beside it | Accepted 2026-12-30 |
| [420](420-the-objects-and-commands-of-web-frames-are-rust.md) | The objects and commands of web frames are Rust: the editor asks a small wasm, every other host the crate, and one script holds them equal | Accepted 2026-12-30 |
| [421](421-the-pages-a-source-takes.md) | The size, the margin and the number of the pages a source takes are worked out in `web-render`, for the editor and for every other host; text beside a block continues in the next frame | Accepted 2027-01-02 |
| [422](422-a-web-document-is-its-source.md) | In an application of its own a web document is its source: the pages follow it in the step of the edit, its `@page` rule is the paper, and a flattened copy leaves it as it is | Accepted 2027-01-02 |

Decisions made in other repositories that this plugin's code rests on are listed in
[`../README.md`](../README.md).
