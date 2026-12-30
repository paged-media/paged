# ADR 418 — The source model and the bake are in Rust, for the editor and for every host

- **Status:** Accepted, 2026-12-30.
- **Scope:** `packages/web-render` (`source`, `template`, `sanitize`, `import_html`, `flow_syntax`,
  `inputs`, `fit`, `bake`, `calls`), `packages/web-file` (new), `packages/web-model` and
  `packages/web-bundle` (which ask them). Applies PM-0026 and PM-0017; the host's side is engine
  ADR 1545. Extends ADRs [403](403-json-wasm-boundary.md), [407](407-baking-flattens-to-native-items.md)
  and [415](415-css-effects-map-onto-native-items.md).

## Context

The layout engine was Rust. What stands around it was TypeScript: the envelope on the label, the
template pass, the sanitiser, the split of an HTML file, the flow rules, the overflow policies, and
the planner that turns a layer into page items. A document on the command line, in a script or in a
job therefore showed its web frames empty, or needed Node with the editor's bundle loaded.

## Decision

1. **`web-render` holds the module's rules, once.** They are its default build and need no layout
   engine; the engine is the feature `blitz`.
2. **The editor's bundle asks them through a second, small wasm** (`bin/web_source*`, the same crate
   without `blitz`). `web-model` loads it when it is imported and keeps its functions and types; one
   door takes a question's name and its arguments as JSON (ADR 403). The layout engine stays a wasm
   of its own, loaded when a frame is first drawn. A checkout without the built file still imports;
   the first question says that it was never built.
3. **`web-file` is the module for a host without an editor.** It reads the web frames of a
   `CanvasModel`, draws them as scene layers, bakes them, opens an HTML file and places one. It uses
   the same rules, the same overflow policies and the same planner.
4. **The bake is one planner.** Its output was recorded from the TypeScript planner over that
   planner's own test inputs, and the Rust one was held equal to it before the TypeScript was
   deleted. Pictures are written as PNG by the planner, so both sides write the same file.
5. **A bake shows what the frame shows.** The editor's bake now fills in the bound values and applies
   the overflow policy, as its render does and as the native one does.

## Consequences

- `web-model` still has no dependency at run time besides its wasm, and none on a DOM.
- A string that is not well-formed UTF-16 crosses with U+FFFD for each lone surrogate.
- The specs of the source model and of the planner run against the wasm, so they need it built;
  `test/wasm-fresh.spec.ts` refuses a stale one of either.
- The document's label and parts are unchanged: a document moves between the editor and any host.
