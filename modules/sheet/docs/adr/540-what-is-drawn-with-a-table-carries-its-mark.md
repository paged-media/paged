# ADR 540 — What is drawn with a table carries its mark

- **Status:** Accepted 2026-12-30. Extends ADRs 505, 530, 537 and 539; used by engine ADR 1540.
- **Scope:** `sheet-file/src/page/{art,binding,place,doors}.rs`, `sheet-file/src/objects/version.rs`,
  `sheet-file/src/session/docstyles.rs`, `sheet-bundle/src/{lower,version-commit}.ts`.

## Context

Data bars, icons, sparklines and pictures over cells are page items beside the table's frame. The session that
drew them knew their ids; a saved document did not say which they were. After it was opened again, the first edit
drew them a second time over the old ones. A host that starts anew with every command would do that at every
write.

Two more things were known to the editor's TypeScript only: how a version of the workbook is stored, and which of
the document's paragraph styles stand for the workbook's.

## Decision

1. **The items drawn with a table carry a mark** in their metadata, `{"v":1,"data":{"drawn":"<mark>"}}`, and the table's
   record in its frame's binding carries the same one (`table.drawn`). The mark is the hash of the content, the page
   and the corner, so two placements of the same cells have two marks.
2. **A refresh and a removal find them by it.** The editor keeps the ids of what it drew itself and reads the marks
   only for a table of an earlier session.
3. **A version of the workbook is made and read in Rust** (`objects::version`): the bytes, the metadata beside
   them, and the name both are stored under. Its hash covers the workbook's name.
4. **The default cell styles come from Rust** (`use_document_styles`), given the document's paragraph styles by id and
   name.

## Consequences

- The workbook of a reopened document can be edited without old bars left under the new ones. Documents
  saved before this carry no marks: their old bars stay once, as before.
- A table placed anew in the same frame takes what was drawn with the old one away.

## Evidence

- `sheet-file/tests/it/page_doors.rs`, `doc_style_map.rs`, `src/objects/tests.rs`.
- `sheet-bundle/test/headless/native-document.headless.test.ts`, on a document written by the native host.
