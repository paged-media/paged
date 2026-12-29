# ADR 1527 — A package holds the faces the text is set in

- **Status:** Accepted 2026-12-29.
- **Amends:** [ADR 1331](1331-one-lazy-shared-font-registry.md): the report names the file of a
  registered face too, and `package` reads it.
- **Scope:** `paged-host` (`package`, `links::fonts`, `FontRegistry::file_of`), `paged-host-api`
  (`DocumentFont.path`).

## Context

Since ADR 1331 a document is set in the faces of its `Document fonts/` folder, of the font folders
and of the system, each found when a lookup asks for it. `package` still collected only the faces
its open options registered (`--fonts`, `--font-family`, `--font`). A document that drew right was
packaged without its fonts, with every one of them reported missing, and a document already
packaged lost its `Document fonts/` when it was packaged again.

## Decision

1. **`package` collects what `paged fonts` reports**: for each family and style the text asks for,
   the file that serves it, wherever the open found it. There is one answer to which face sets a
   text, and both commands give it.
2. The file goes into `Document fonts/` under its own name; a second file of that name from another
   folder is numbered (`Text-2.otf`).
3. The fallback face (bundled, or the one `--font` names) is collected where it serves its own family.
   Where it stands in for a missing family, that family is reported missing.
4. A registered face's row names its file. A face given as bytes has none.
5. The licence rule is unchanged: a face whose `fsType` forbids it is reported and not copied.
6. A script's report names a face's file only inside the script's sandbox, as `doc.fonts` does
   (ADR 1331).

## Consequences

- A package draws the same pages on a machine without the fonts
  (`paged-host/tests/it/fonts.rs`, `a_package_draws_as_the_document_did`): from `Document fonts/`,
  from a font folder and from registered files.
- A face given with `--fonts` that no text uses is no longer read by `package`. It was never copied.
- A system collection (`.ttc`) is copied whole. A script in a sandbox gets the system faces its
  document is set in with the package; `noSystemFonts` keeps a host from offering them.
- `paged-node` hands its JavaScript host the same files (extensions ADR 1119).
