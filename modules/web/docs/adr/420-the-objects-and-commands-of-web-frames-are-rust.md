# ADR 420 — The objects and commands of web frames are Rust, the same for every surface

- **Status:** Accepted, 2026-12-30.
- **Scope:** `packages/web-render` (`objects/`, `css_vars.rs`, `lint.rs`, `starters.rs`, `words.rs`),
  `packages/web-file` (`objects.rs`, `source.rs`, `draw.rs`), `packages/web-bundle`
  (`object-model.ts`, `source-part.ts`, `bake.ts`, `bake-to-document.ts`), `packages/web-model`
  (`css-vars.ts`, `diagnose.ts`, `css-flow.ts`, `templates.ts`), `packages/web-conformance/objects`,
  `engine/core/crates/paged-host/src/modules/web.rs`. Extends ADRs
  [413](413-object-model-and-document-values-in-the-document-label.md) and
  [418](418-one-source-model-and-bake-in-rust.md); applies engine ADRs 1539 and 1540.

## Context

ADR 418 put the source model and the bake into Rust. The object model on top of them — what
`webFrame`, `templateVar` and `cssVar` hold, what a write changes, what the commands do — was still
TypeScript, so a script, a job, `/run`, MCP and the command line had none of it.

## Decision

1. **`web_render::objects` answers for the module.** It says what a property holds, what a write
   changes (a `Plan`: which sources to hold, which frames to make, which to delete) and what a command does
   (a `Run`). It sees the document through one trait, `Document`, and never changes it. The host
   carries out the plan and makes one undo step of it.
2. **The editor asks the same code through `web_source`.** `object-model.ts` gathers what a question
   needs (the frames' labels and parts, the document's values, the pages) and carries out what comes back.
   `web-file` gives the same trait over a `CanvasModel`, and `paged-host` carries it out there.
3. **One script proves it.** `web-conformance/objects/objects.js` reads, writes, undoes, refuses, renders
   and bakes, and prints schemas and commands. The editor's host and `paged-host` run it and must log
   `objects.log` line for line.
4. **What a frame has to say has one wording.** `web-render/words.json` holds the English of the findings
   that both sides report. The bundle's catalogue is held equal to it and has the translations.
5. **One command is the editor's:** `openWebSource` opens its panel. A `renderWebFrame` without an
   editor lays the frame out and hands the engine its layer; the layer is no edit, as in the editor.
6. **`templateVar/data.*` is null without an editor**, and a write of it is refused with the editor's
   words. The value is the first record of a dataset provider, which a person publishes in the Data panel
   for as long as the document is open; the document does not hold it.

## What changed for the editor

- A flow that is baked puts each named flow into its own frames. Before, every frame that received
  a second flow got the first one's text.
- A bake reports the same findings as a render: unknown values, faces, resources and what does not fit.
- A command on a frame whose stored source is gone is refused with the reason. Before, it worked on
  an empty source.
- Threading and unthreading change the chain itself. A recipient that was deleted since no longer
  makes the command fail.
- A new web frame may name existing frames in its `flow`.
- A custom property whose value ends in an escaped quotation mark is refused, not written broken.

## Consequences

- `web_source` grows to 904 kB (270 kB compressed); its limit in the manifest is 942 kB.
- A web frame made without a page goes on the first page (engine ADR 1540, 4); in the editor on the
  page in view.
- `web-model/src/source-text.ts`, the typing in a frame on the page, stays TypeScript: it works on
  the browser's nodes and no other surface has it.

## Evidence

- `web-render/src/objects/tests.rs`; `paged-host/tests/it/parity.rs`; `web-bundle/test/conformance/`
  `objects-parity.spec.ts`; `web-bundle/test/words.spec.ts`.
- Before the TypeScript was deleted its answers to 45,184 questions were recorded and the Rust ones
  compared: equal but for the escaped quotation mark above.
