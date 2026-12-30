# `paged` — the engine on the command line

One binary that opens IDML or `.paged`, authors through the script
bridge, renders what the editor renders, exports IDML / `.paged` / PDF,
and verifies the result.

```bash
cargo build --release -p paged-cli      # → target/release/paged
```

It is the `paged` npm installs (docs/adr/PM-0021): `npx paged …` from
`@paged-media/paged` runs this binary, built per platform by
`.github/workflows/paged-binaries.yml` (macOS arm64 and x64, Linux arm64 and
x64 static on musl, Windows x64) and published in one package per platform,
`@paged-media/paged-<platform>`. A release build reports the release's version
(`PAGED_RELEASE_VERSION` at build time, `paged --version` and `paged mcp`'s
`serverInfo`); the shipped profile is `cli-dist` (release, stripped):

```bash
cargo build --profile cli-dist -p paged-cli --bin paged
```

## Why it exists

Everything the engine can do used to be reachable only from a browser.
The older binaries each hold a slice and none holds two: `paged-inspect`
has fonts, ICC, links and every renderer diagnostic but parses IDML
directly, so it cannot see a `.paged` container's native model part;
`paged-run` is the only one that can, but constructs
`CanvasOptions::default()` — no fonts, no ICC — so its sessions shape no
glyphs at all.

`paged` closes that gap by driving **`WorkerCore::dispatch`**, the same
typed door the editor's worker uses. One code path, so the CLI cannot
apply a mutation or load with options the editor cannot express — and
fonts, colour management, PDF export, container parts, scripting and
undo come for free.

## Commands

```bash
paged render  <doc> [--page N|ID] [--all] [--dpi N] -o <file|dir>
paged inspect <doc> [--json]
paged script  <doc> <script.js> [-o out.paged|.idml|.pdf] [--render p.png]
paged export  <doc> -o <file.pdf|.idml|.paged> [--format idml|paged|pdf]
paged new     [--size letter|a4|WxH] [--format paged|idml] -o <file>
paged place   <doc> <frame> <picture> [--fit MODE] [--page N] [--artwork] -o <file>   # bytes in; an SVG as native items
paged place   <doc> <frame> <workbook> [--sheet NAME] [--range CELLS] [--chart N] -o <file>   # cells as a table, or a chart
paged bake    <doc> [frame]… -o <file>   # a web frame's content as page items
paged diff    <reference.png> <candidate.png> [--json] [--heatmap f.png]
paged gen     emit --sample NAME | emit-all [--out DIR]
paged read    <question> <doc> [args]     # the engine's diagnostic reads
paged parts   list|read|write <doc> …     # a .paged container's content parts
paged describe [--compact]                # the capability catalog, no document
paged digest  <doc> [--compact]           # the verification oracle, as JSON
paged session [--mount VPATH=DIR]… [--role R]   # the paged-run NDJSON protocol
paged invoke  <doc> <op> [args] [--role R] -o <file>   # any wire operation of `paged ops`
paged mcp     [--library DIR] [--role R]   # the MCP tools over stdio, for an agent
paged serve   [--port N] [--instances N] [--queue N] [--queue-bytes N]   # paged's HTTP API (also: engine-serve)
paged links   list <doc> [--json] | relink <doc> <link> <file> -o <f> | embed <doc> [link]… -o <f>
paged sign-off <doc> --by NAME [--note T] [--json] -o <f>   # approve the publication contract
paged fonts   <doc> [--json]                         # what serves each font: the missing-font report
paged ids     serve -port N | wsdl | run <script> | converter   # InDesign Server compatibility
```

Every document command takes the same asset flags:

```
--fonts <dir|file>                  repeatable; a directory is read one
                                    level deep and each face is asked
                                    for its own family name
--font-family "Name[/Style]=path"   repeatable; wins over --fonts
--font <file>                       fallback face for text that names
                                    no family
--cmyk-profile <name|path>          a path, or a name resolved against
                                    the host's installed profiles
--font-folder <dir>                 repeatable; faces read when the
                                    document asks for their family
--no-system-fonts                   leave the system's font folders out
--link-folder <dir>                 repeatable; where a link is looked
                                    for when it is not where it says
--link-map "FROM=TO"                repeatable; a link of another
                                    machine, found with TO for FROM
```

A document draws its linked pictures from disk (engine ADR 1330): a link's
own path, `--link-map`, the document's folder and its `Links/`, then
`--link-folder`. Its faces come from the flags' faces, the document's
`Document fonts/`, `--font-folder` and the system's fonts (engine ADR 1331).

### Fonts and colour: the ordering rule

It is the reason opening a document is one function, the application
host's `DocSession::open` (`crates/paged-host`, engine ADR 1317), which
every subcommand and every other surface calls. Fonts are registered **before** `LoadDocument`, because the
registry seeds shaping at load and a later registration cannot
retroactively shape anything. A colour profile is registered and then
made the working space with `SetColorSettings` **after** load, because
the model binds its profile at load. Getting either backwards produces
a document that looks right in the log and wrong on the page.

When `--cmyk-profile` is absent, the file `$PAGED_CMYK_PROFILE` names is
used, else the profile the document asks for by name, among the host's
installed ones: the working space it was saved with, then the one it
declares (engine ADR 1525).

**Core ships no fallback face.** Text whose family no registered font
answers for is not shaped, and an unshaped page renders white. The CLI
says so on stderr rather than letting a blank PNG look like a renderer
bug:

```
warning: 2 text run(s) shaped 0 glyphs — no registered font answered
         for them, so the text will not appear.
```

`paged inspect` reports the same counts (`content  1 frame(s), … 0
glyph(s)`).

### Parity

`paged render` reproduces the editor's own canvas render. The assertion
that keeps it honest, against the 134-page annual:

```bash
paged render showcase.paged --page 1 --dpi 163.2 \
  --fonts corpus/fonts \
  --cmyk-profile "Coated FOGRA39 (ISO 12647-2:2004)" -o p1.png
paged diff editor/…/showcase/pages/page-001.png p1.png
```

mean ΔE 0.494, SSIM 0.9996 — and all 134 pages render in ~16 s, against
four minutes for the Playwright round trip it replaces.

### Scripting budgets

`paged script` runs with a **60 s** wall clock (`--timeout`, or `none`
to disable the deadline) and `--max-loop-iterations`. The shipped
`ScriptBudget` default is 2 s, justified in `paged-script` as an
editor-REPL guard — the right rule for a REPL and the wrong one for a
batch CLI, where authoring a 134-page document is the job rather than a
hang.

Raising it _on the wire_ would be protocol drift, so `ExecuteScript` and
`session`'s `run-script` both keep the 2 s default: the docs gate
validates its corpus against the shipped default, and quietly raising it
there would let an example that times out in the editor pass the gate.

`paged script` runs on the application host (engine ADR 1323): a script
opens, creates, saves, exports, renders and closes documents itself
(`paged.open`, `paged.create`, `doc.save`, `doc.export`, `doc.render`,
`doc.close`) through the same host functions the commands call, in the
sandbox `--mount VPATH=DIR` / `--mount-read-only VPATH=DIR` name (the
working directory at `/` when none is named). DOC is optional; given, it
is the script's active document, and `-o` / `--render` still write it:

```bash
paged script doc.paged build.js -o out.pdf --render p1.png
paged script job.js --mount /in=./templates --mount /out=./out
```

Scripts, documents and paged's object model:
[`docs/automation/scripting.md`](../../docs/automation/scripting.md).

### Images and SVG from a script

`paged.placeImage(frame, uri)` writes a link, which the document draws
from disk (engine ADR 1330). After the script, `paged script` embeds
every link it can find on disk, as it always has — the uri absolute,
`file://`, or relative to the script's folder, the document's folder,
then the working directory — with the fitting the call asked for, so the
file it writes carries its pictures wherever it goes. A link no file
serves stays a link and is reported. `paged links embed` embeds a
document's links on their own.

What a file is, its content says, not its name (engine ADR 1537). An SVG
or a DXF, there or through `paged place`, is a drawing rather than a
picture: it goes through the engine's SVG import (`RequestSvgImport`,
engine ADR 1031) as native, editable page items, fitted proportionally
and centred in the frame's box, and the frame is removed. Its colours
become swatches; anything the import approximates is reported.
`--artwork` does the same with an EPS or a page of a PDF or Illustrator
file, which go into the frame as pictures otherwise; `--page N` picks the
page either way.

A Word, RTF or OpenDocument text takes the frame's place with its text,
tables and pictures (doc ADR 631). So do the cells of a workbook, as a
table, or a chart of it, as large as the frame (sheet ADR 538): `--sheet`,
`--range` (`B2:D9`, a name or a table), `--chart N`, `--headings` and
`--gridlines` say what; without them it is all used cells of the first
sheet shown. A script gives the same as options of `paged.placeFile`.
An HTML file placed makes the frame a web frame; opened (`paged export
page.html -o page.pdf`) it is a document of its own, with the files it
names beside it (engine ADR 1545, web ADR 419). A web frame shows its
HTML in every file the command line writes; `paged bake` makes text,
paths and pictures of it.

`paged place --layers <doc> <frame> file.psd` places a PSD's LAYERS
instead (`RequestPsdLayersPlace`, engine ADR 1099): each pixel layer a
frame at its place on the canvas, the canvas's top-left at the frame's,
with its pixels, blend mode, opacities and layer style (drawn by the
engine's layer-style evaluator, editable as effects); the frame is
removed and what a frame could not carry is reported.

```js
// build.js — beside photo.jpg and logo.svg
const page = JSON.parse(paged.pages())[0].selfId;
paged.placeImage(
  paged.insertFrame(page, [36, 36, 300, 400]),
  "photo.jpg",
  "FillProportionally",
);
paged.placeImage(paged.insertFrame(page, [320, 36, 380, 236]), "logo.svg");
```

## `paged read` — the diagnostic questions

Seventeen of the engine's wire reads had no verb here, so a question the
editor's Inspector asks routinely could not be asked from a shell. Each
is now a subcommand, and each prints **the engine's own reply
envelope** — `{"kind": …, "payload": …}`, the same shape the NDJSON
session emits and the editor receives, so `jq` and a plugin are reading
one thing:

```bash
paged read layers doc.paged
paged read collection doc.paged swatches
paged read story-content doc.paged Story/u0
paged read element-properties doc.paged textFrame:u12
paged read element-geometry doc.paged textFrame:u12 oval:u3
paged read planar-regions doc.paged oval:u2 oval:u3 [--point X Y]
paged read color-compute doc.paged CMYK --value 0 --value 100 --value 100 --value 0
paged read font-face doc.paged Inter -o face.ttf --fonts corpus/fonts
paged read swatch-library doc.paged -o swatches.ase
paged read provenance doc.paged 'storyRange:Story/u0@0..5' --path characterFontSize
paged read style-impact doc.paged 'style:paragraph/Body' --path characterFontSize --value 11
paged read explain doc.paged textFrame:u12 --aspect overset
```

The last three are the direct editor's reads (engine ADR 1389): where a
value comes from, what a style change would move (a dry run, nothing
written), and an item's X-Ray with the lines its overset text would set.

`--compact` gives one JSON line for a pipe. Element arguments take the
`kind:id` address `paged.set` takes — the grammar is `paged-wire`'s, so
the CLI and the script bridge cannot disagree about what an address is.
Reads that serve BYTES (`font-face`, `placed-asset`, `swatch-library`)
write them with `-o` and print the metadata; a read that finds nothing
writes no file and exits non-zero, because an empty file is what a
successful read of an empty thing looks like.

**There is deliberately no `paged wire <json>`.** It would reach every
remaining message kind at a stroke and be a second general door:
`paged session` already speaks the whole protocol, one message per line,
from the same `WorkerCore::dispatch`.

## `paged parts` — the container

A `.paged` file is a ZIP that is also a valid IDML package, carrying
native content parts beside the model. The engine has had the door since
protocol 51; this is it on a command line.

```bash
paged parts list  doc.paged [prefix]
paged parts read  doc.paged paged/plugins/web/page.html [-o out.html]
paged parts write doc.paged paged/my-tool/data.json data.json \
      --caller my-tool --save out.paged
```

Two rules travel with the door rather than being re-stated here. A write
lands in the loaded model and **`--save` is what puts it on disk** — a
container write is not something to do by accident. And the C-34 caller
gate applies from the CLI exactly as from a bundle: `--caller my-tool`
may only write `paged/my-tool/…`.

## `paged describe` and `paged digest`

`describe` prints the capability catalog — host functions, the id
grammar, the settable property paths, the wire ops, the constraints —
with no document. It is what a consumer (or a model writing a script)
reads to learn the surface, and until now the only way to get it was to
speak NDJSON at `paged session`: the thing that tells you what the CLI
can do was the one thing the CLI could not tell you.

`digest` is the verification oracle in machine form. `paged inspect`
already shows the per-page digests as a column of a human table; this
prints `{pageDigests, combined, stateHash}`, byte-identical to the
session's `{"cmd":"digest"}` because both call the same function.

## The session's role

`paged script`, `paged invoke`, `paged session` and `paged mcp` take `--role
author|editor|filler|viewer` (engine ADR 1001; default `editor`). An author
writes a template's policy and tags its fields, a filler changes what the
template permits, a viewer changes nothing.

```bash
paged invoke brochure.paged tagItem '{"item":"u12","tag":"Logo"}' --role author -o tagged.paged
paged mcp --role filler
```

Whoever starts the command chooses it, and it is the most the run can have: it
holds for every document of the run, those a script opens or makes included; no
tool takes a role, no script can read or change it, and a session's `template`
request may only lower it. It binds what the engine
does to a document. `commit_parts` edits a version's parts without the engine, on
the agent's own branch, which the library's owner reviews and merges.

## `paged library`

The library of documents `paged mcp` serves (`--library`, default
`$PAGED_LIBRARY`, else `~/.paged/library`), each a repository with its
versions.

```bash
paged library import brochure.idml
paged library list
export PAGED_SERVER_TOKEN=…
paged library push  brochure --server https://paged.example --repo studio/brochure
paged library pull  brochure
paged library clone studio/brochure --server https://paged.example
```

A document remembers where it last synced. A push does not overwrite a
version the document does not know, and a pull does not merge (engine
ADR 1524).

## `paged session`

The `paged-run` NDJSON protocol, byte for byte — same greeting, same
commands, same one-reply-per-request discipline. `paged-run` remains its
own binary delegating to the same module, so its two live consumers
(editor-server's automation lane and the docs scripting gate) are
untouched.

The additions are **additive**: a host that sends none of them speaks the
protocol it always spoke.

```jsonc
{"cmd":"load","path":"doc.paged",
 "fonts":["corpus/fonts"],                  // directories or files
 "fontFamily":["Inter/Bold=/path/Bold.ttf"],
 "defaultFont":"corpus/fonts/Other.ttf",    // the fallback face, in place of the bundled one
 "noDefaultFont":false,                     // true: text no face answers for is not set
 "cmykProfile":"Coated FOGRA39 (ISO 12647-2:2004)",
 "pdf":{"mode":"image","maxPages":3,"comments":false}}  // how a PDF opens

{"cmd":"new-blank","width":612,"height":792, /* …the font and profile fields… */ }
{"cmd":"register-font","family":"Inter","style":null,"path":"…"}
{"cmd":"register-color-profile","name":"Coated FOGRA39","path":"…"}
{"cmd":"export","format":"pdf","out":"out.pdf","options":{"standard":"pdfx4"}}
{"cmd":"render","page":0,"dpi":96,"out":"p.png","backend":"cpu"}
```

Without any of them a document opens as `paged` opens it: text no face
answers for is set in the bundled face (Inter), and the document's own
profile is used when it is found.

Three behaviours worth knowing:

- **A script reaches what the flags name.** It runs on the application
  host, as `paged script`'s does (ADR 1523), but has no files and no
  network until `--mount VPATH=DIR` and `--allow-origin` give it some.
- **`register-*` applies to the NEXT load.** The registries seed shaping
  when the document is built, so registering after a load cannot
  retroactively shape text already laid out. The reply says so rather
  than looking like it worked.
- **`backend` is refused, not downgraded.** The headless rasterizer is
  the CPU one (`vello_cpu`), so anything but `"cpu"` errors (`"vello_cpu"`
  and the lane's former name `"tiny-skia"` are accepted as aliases).
  Answering a `"vello"` request with CPU pixels would report a GPU render
  that never happened.

`run-script` keeps the shipped 2 s budget — see above.

## `paged serve` (also `paged engine-serve`)

paged's own HTTP API, a service of the one server `paged-serve` (engine ADR 1324):
paged.server's headless lane runs it in a container, locally it runs on a port. It keeps
nothing between calls: each call brings the document and takes back what the engine made
of it, so any instance answers any call. `engine-serve` is the same command under its
earlier name, which the lane's container starts; both spellings take the same flags.

`POST /run` takes JSON:

| Field         | Meaning                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------- |
| `file`        | the `.paged` or `.idml`, base64 (required)                                                  |
| `script`      | a `paged.*` script to run first                                                             |
| `render`      | `{page, dpi?}`: a page (1-based) as PNG                                                     |
| `export`      | `true` (the `.paged`), a format (`"paged"`, `"pdf"`, `"idml"`), `{format, pdf?}`, or a list |
| `cmykProfile` | an ICC CMYK profile, base64: this call's working space and PDF/X output intent              |

`export.pdf` is the PDF options as the session protocol spells them (`standard: "pdfx4"`,
`pageFrom`/`pageTo` 0-based, `outputIntentProfile`, `cropMarks`, `bookmarks`, `tagged`, …).
The answer is `{output, error, png?, file?, format?}`; a list of exports answers
`files: [{format, file}]` in the order asked. A PDF/X export (`pdfx4`, `pdfx1a`, `pdfx3`)
needs a CMYK profile: the server's `--cmyk-profile`, the call's `cmykProfile` (which wins for
that call), or the one the document declares; `pdfx1a` and `pdfx3` flatten transparency with
`flattener: "vector"` or `"raster"` (engine ADRs 1335–1337), and refuse a document that holds
any without one. A call the engine cannot answer is `422 {error}`, a body that is not
JSON `400`. `GET /healthz` answers `ok`.

Concurrency: `--instances` (earlier `--workers`) instances of the server's pool (default:
the machine's parallelism) each answer one call at a time, every call on an engine session
and scratch directory of its own, so concurrent calls share no document state. Calls beyond
the instances wait in a queue of `--queue` calls (default 64) and `--queue-bytes` (default 1 GiB); one more is answered `503` at
once, for the caller to retry. Each instance is a child process its supervisor starts again
when it ends (`--isolation process`, the default; `thread` for development): a call that
panics or crashes its instance (an abort, a stack overflow, running out of memory) is
answered `500`, and the next call runs. `--script-timeout SECONDS` is the script's
wall-clock budget, and an instance that has not answered a grace later is killed (`504`).
`--port-per-instance` gives instance k the port N+k, `--admin-port` serves the admin
endpoint (status, instances, restart, shutdown; `ping`, `kill`), and `--home DIR` a
configuration home (`fonts/`, `profiles/`, `logs/`; engine ADR 1328). Every answer closes
its connection. A caller that takes
more than 60 s to send a request's head or body is dropped. One JSON line per request goes
to standard error (`{"event":"request",…}`).

## `paged ids`

InDesign Server compatibility (PM-0022), an adapter on the generic core:

- `paged ids serve -port N [InDesign Server's flags] [--instances N] [--script-timeout S] …`
  serves InDesign Server's SOAP interface (`RunScript`, `BeginSession`, `EndSession`) on
  `paged-serve`, with instances (one by default, each a supervised child process) whose
  documents persist between calls and sessions that stay on their instance; the WSDL is at
  `GET /service?wsdl` (engine ADRs 1325, 1329, `docs/automation/soap.md`; every flag in
  `docs/automation/ids-flags.md`).
- `paged ids wsdl [--location URL]` prints that description.
- `paged ids run <script> [--arg name=value]… [--lang javascript|uxpscript] [--json]` runs
  a script as `RunScript` runs it, through the same function, without HTTP.
- `paged ids converter [-o converter.jsx] [--source DIR] [--recursive] [--pdf PRESET]` prints
  the script that converts InDesign documents to IDML in your own InDesign, with
  `conversion-report.json`; `app.open` of an `.indd` then opens the `<name>.indd.idml` beside
  it (engine ADR 1332).

Scripts see the working directory as their file system.

## What it is not

`paged-inspect` still exists and still should. It drives the raw
pipeline, with its own `--links-dir`. `paged` reads a document's links
through the application host's source (engine ADR 1330), which the
editor's canvas leaves out: its pictures reach it as bytes.
