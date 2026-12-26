# ADR 1505 — A container part an item names is not deleted

- **Status:** Accepted 2026-12-23. Extends [ADR 1502](1502-a-copied-item-carries-the-container-parts-it-names.md).
  No protocol number: the reply is the same.
- **Scope:** `paged-canvas` (`CanvasModel::delete_paged_part_as`, `model/snippet_parts.rs`
  `item_names_part`).

## Context

A module that keeps sources for its frames deletes the ones no frame needs. It has to know every item
that names one, and no door lists them all: the scene tree has the items of the pages, not those of the
parent pages or the symbols. A module that asked the tree would delete the layers of a picture on a
parent page.

## Decision

`DeletePagedPart` keeps a part that an item of the document names, and answers `existed: false`, as for a
part that is not there. What names a part is the rule a copy follows (ADR 1502): a string in the item's
`x-paged:<module>` label that is the part's path, in the module's folder or in full, or its file name
when that is a content hash; or the medium of a frame. A label of that module that mentions the file
and is not readable JSON counts as naming it.

The engine looks at the labels of every spread, parent page and symbol. It does not follow a part to the
parts that one names, nor the undo history, nor the document's own label: those are the module's to
know.

## Consequences

- A module that wants a part gone takes its name out of the label first.
- The command line says so: `paged parts delete` reports that nothing was deleted, and why.
