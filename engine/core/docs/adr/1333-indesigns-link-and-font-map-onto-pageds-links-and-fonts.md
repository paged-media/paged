# ADR 1333 — InDesign's Link and Font map onto paged's links and fonts

- **Status:** Accepted 2026-12-07.
- **Scope:** `paged-compat-ids-dom` (`dom/classes/Link.toml`, `Font.toml`, `Document.toml`'s
  `links` and `fonts`; `dom/enums/LinkStatus.toml`, `FontStatus.toml`; `src/dom/links.rs`;
  `model.js`'s `links`, `relink`, `updateLink`, `embedLink`, `fonts` and `open`'s `saveTo`;
  `dom/doc.rs`'s `app.open`), `corpus/ids-scripts` (the `links-fonts` case and its template), the
  conformance harnesses' App-hosted runners. Phase 3A, adapter track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md); maps
  [ADR 1330](1330-links-are-read-from-disk-when-a-document-draws.md),
  [ADR 1331](1331-one-lazy-shared-font-registry.md) and
  [ADR 1332](1332-a-document-opens-under-another-name-indesign-documents-through-their-idml.md)
  the way [ADR 1327](1327-indesign-documents-are-pageds-own-objects.md) maps documents.

## Context

InDesign Server scripts check a template's links and fonts before they export (a missing picture
or font fails the job), relink pictures to the job's files, and refresh links that changed. paged's
own reports exist now (ADRs 1330, 1331); the adapter had no `Link` or `Font`.

## Decision

The adapter maps names and numbers onto paged's reports, read through paged's object model as
every document member is (ADR 1327): `doc.links` and `doc.fonts` of the run's model, called
through `model.js`. Nothing here finds a file or a face.

- **`document.links`** is a collection of `Link`s, one per row of paged's link report, in its
  order; a link is known by paged's link id (its frame's address), `id` the frame's number. Its
  members: `name`; `filePath` (the sandbox path it resolves to, else the path the link names);
  `status` as `LinkStatus` (`normal` → `NORMAL`, `missing` → `LINK_MISSING`, `outOfDate` →
  `LINK_OUT_OF_DATE`, `embedded` → `LINK_EMBEDDED`; `LINK_INACCESSIBLE` is never answered);
  `linkType` (paged's kind of file under the name InDesign gave it in the recording: `Portable
  Network Graphics (PNG)`, `JPEG`, `TIFF`, `Photoshop`, `EPS`, `Adobe Portable Document Format
  (PDF)` for a PDF and for an Illustrator file, which places through its PDF); `size`;
  `relink(File)`, `update()` and `unlink()`, which embeds, as InDesign's does; `isValid`,
  `toSpecifier`, `getElements`. InDesign 20 has no `linkResourceModified` on a link (it throws
  "Object does not support the property"), so the adapter has none either.
- **`document.fonts`** is a collection of `Font`s, one per row of paged's font report: `name`
  (family and style, tab-separated, as InDesign names a font), `fontFamily`, `fontStyleName`,
  `postscriptName`, `status` as `FontStatus` (`installed` → `INSTALLED`, anything else →
  `NOT_AVAILABLE`: a font no face of its own sets is not available to the document, whatever
  stands in for it), `location` (the face's sandbox path). InDesign throws on the style name
  (15882) and the location (15875) of a font that is not available; paged answers them.
- **The enumerations' numbers** are InDesign's, observed in the desktop application (version
  20.0.1): every member of `LinkStatus` and `FontStatus`.
- **`app.open` of an `.indd`/`.indt`** opens the IDML beside it under its own name (ADR 1332).
- **The conformance harness's runners** all run on paged's application host now: the adapter's
  own runner (it ran on the test host, which reads no link from disk and finds no face), the SOAP
  runner and `paged ids run`; a recorded run's exports leave out InDesign's font cache list
  (`AdobeFnt*.lst`) it writes into a `Document fonts/` folder it activated.

## Evidence

- `corpus/ids-scripts/links-fonts`: a template paged authored (`templates/links-fonts/author.js`)
  whose eight pictures (PNG, JPEG, TIFF, PSD, EPS, Illustrator, PDF, and one gone) are linked by
  paths of another machine, seven found in the job's `Links/` folder, set in Lora (served by the
  job's `Document fonts/`), Open Sans (installed) and a font nobody has. The script lists every
  link's name, status, `linkType` and size, and every font's name and status. Recorded in InDesign
  desktop: InDesign finds the seven in `Links/` (`NORMAL`), the gone one `LINK_MISSING`, Lora from
  the `Document fonts/` and Open Sans `INSTALLED`, the third `NOT_AVAILABLE` — and paged answers
  the same on every runner (result, console, error, state).
- `corpus/ids-scripts/links-relink`: the missing link relinked to a file beside it, an EPS
  embedded with `unlink()`, a present link updated; every link's name and status after.
- `crates/paged-cli/tests/it/ids_links.rs`: through `paged ids run`, a document's links and fonts
  read as paged reports them, a missing link's path and size, `relink` and `unlink`, and
  `app.open` of an `.indd` through its IDML.
- `src/dom/links.rs` unit tests: the status and kind mappings.
- A link written by a relative path (`Links/photo.jpg`) is not a link to InDesign: an IDML opened
  in InDesign lists no link for it, where paged resolves it beside the document. The template keeps
  to absolute paths.

## Consequences

- `dom-gen` counts 31 classes; the census's weighted coverage rises with `links`, `fonts`,
  `status`, `filePath`, `relink` and `update`.
- `app.fonts` (every installed font) is not described: paged's registry is per document and lazy;
  it waits for a script that needs it.
