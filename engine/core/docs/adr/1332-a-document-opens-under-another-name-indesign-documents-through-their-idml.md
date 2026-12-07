# ADR 1332 — A document opens under a name not its source's; an InDesign document opens through its IDML, which the converter writes

- **Status:** Accepted 2026-12-07.
- **Scope:** `paged-host-api` (`OpenOptions.saveTo`), `paged-host` (`App::open_file`: the
  document takes `saveTo` as its own; the sandbox maps it), `paged-compat-ids-dom` (`converter`:
  the converter's script, `redirect`; `app.open` of an `.indd`/`.indt`), `paged-cli` (`paged ids
  converter`). Phase 3A of [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md)
  (§3: IDML, never INDD).

## Context

PM-0022 §3 decides that paged reads IDML and its own `.paged`, never InDesign's binary `.indd`:
customers convert their templates once, in their own InDesign, with a script `paged ids
converter` prints, and a script that opens `job.indd` opens the sibling IDML in its place. Two
things were missing: a way for a document to be read from one file and be another (its name, the
file a save in place writes), and the converter. ADR 1327 refused an `.indd` open outright.

## Decision

### 1. What is generic, and what is the adapter's

**Generic (paged's):** a document can be read from one file and take another as its own —
`OpenOptions.saveTo` (`saveTo` in a script's open options) names the file the document is named
after and saves in place to; its links and fonts are still found beside the file it was read from.
Saving in paged's own format under any name was already generic: `App::save` writes IDML for an
`.idml` path and `.paged` bytes for every other, and opening reads a package by its content, not its
name. The command line has no flag for it (`-o` names where a command writes; the parity table
records the reason).

**The adapter's:** that `.indd` and `.indt` are InDesign documents; where their IDML is looked for
(`<name>.indd.idml`, then `<stem>.idml`, beside the document); that a file under such a name that
holds a package (a zip) is paged's own save and opens as itself; the error text that names the
converter; and the converter itself.

### 2. `app.open` of an InDesign document

`paged_compat_ids_dom::converter::redirect` answers, for an `.indd`/`.indt` sandbox path: the
path itself when it holds a package; else the first sibling IDML; else the message naming `paged
ids converter`, which `app.open` throws as an `indd` unsupported error (as ADR 1327's refusal did).
A sibling IDML opens with `saveTo` the requested path — not as an untitled copy, as an IDML
otherwise opens — so `doc.name` and `doc.fullName` are the `.indd`'s, `doc.save()` writes paged's
bytes under that name, and `app.open` of the same name afterwards opens them as themselves.

### 3. The converter

`paged ids converter [-o FILE] [--source DIR] [--target DIR] [--recursive] [--pdf PRESET]
[--overwrite]` prints (or writes) an ExtendScript file, `converter.jsx` with its defaults set,
that customers run in their own InDesign (the Scripts panel, or a runner that passes
`app.scriptArgs`: `source`, `target`, `recursive`, `pdf`, `overwrite`). Without interaction it
opens each `.indd`/`.indt` of the source folder (its subfolders with `recursive`), notes the links
that are missing or inaccessible and the fonts that are not installed, exports
`<name>.indd.idml` (and with `pdf` a reference PDF through that preset) into the target folder
(the source by default, where `app.open` looks), closes the document without saving, and writes
`conversion-report.json` there: per document its status (`converted`, `converted with warnings`,
`failed`, `skipped` when the IDML is already there), its pages, its missing links (name, path,
status) and fonts (name, family, style, status), the error of a failure, and a summary. It sends
nothing anywhere and changes no document. Its source is `crates/paged-compat-ids-dom/src/converter.jsx`,
ES3 as InDesign's engine wants it.

## Evidence

- `paged-compat-ids-dom` unit tests: the script carries its configuration; an `.indd` opens its
  `<name>.indd.idml`, else its `<stem>.idml`, a package saved under the name opens as itself, and
  without either the message names the converter.
- `crates/paged-cli/tests/it/ids_links.rs`: through `paged ids run`, `app.open("job.indd")` beside
  `job.indd.idml` opens a document named `job.indd` with its links; `doc.save()` writes paged's
  bytes under `job.indd`, which opens again; an `.indd` with no IDML is refused naming the
  converter. `tests/dom.rs` keeps ADR 1327's cases (a document saved as `.indd` reopens; a real
  one is refused).
- The goldens of `paged ids converter` (written, an unwritable target, a usage error).
- The converter run in InDesign desktop (20.0.1) through
  `tooling/oracle/indesign/scripting/run-script.sh` with `source`, `recursive` and `pdf` (the
  built-in high-quality print preset) on two InDesign documents authored for it — the
  `links-fonts` template and the conformance template saved by InDesign as `brochure.indd` and
  `nested/card.indt`: both converted (`brochure.indd.idml`, `nested/card.indt.idml`, a reference
  PDF each), the report naming the brochure's missing link (`gone.png`, `LINK_MISSING`) and
  font (`Paged Missing Sans` Bold, `NOT_AVAILABLE`) and status `converted with warnings`. A
  first run found that reading the style name of a font that is not available throws in InDesign;
  the converter reads it from the font's name. Through `paged ids run`, `app.open("brochure.indd")`
  then opens the IDML InDesign wrote under the `.indd`'s name with its eight links (seven `NORMAL`,
  `gone.png` `LINK_MISSING`), and `nested/card.indt` its two pages. Run locally (InDesign documents
  are not committed).

## Consequences

- ADR 1327's refusal of every `.indd` open stays only for a document with no IDML beside it.
- The converter is the one InDesign-side tool paged ships; it runs in the customer's InDesign
  under their licence. paged never reads `.indd` (PM-0022 non-goal).
