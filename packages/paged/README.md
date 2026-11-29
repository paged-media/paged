# @paged-media/paged

The paged engine, as wasm-bindgen modules for the browser and Node, and the `paged` command
line over it. One package, three entry points, each its own wasm module, so a page loads
only the one it imports:

| Import                          | What it is                                                                                                                                                                                |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@paged-media/paged`            | The editing canvas the editor's render worker runs: the wire types, the document model and WebGPU rendering.                                                                              |
| `@paged-media/paged/introspect` | The engine's read-only introspection (`Inspector`). `@paged-media/paged/introspect/catalog.json` is the static capability catalog; `describeCatalog()` returns the same data at run time. |
| `@paged-media/paged/repo`       | The document repository (`Repository`): a document kept as versions, branches and releases in packs its host stores. It has no engine and no wire.                                        |

Each entry's wasm is importable on its own (`…/paged_canvas_wasm_bg.wasm`,
`…/introspect/paged_introspect_wasm_bg.wasm`, `…/repo/paged_repo_wasm_bg.wasm`), for bundlers
that take a wasm URL:

```ts
import init, { Repository } from "@paged-media/paged/repo";
import repoWasmUrl from "@paged-media/paged/repo/paged_repo_wasm_bg.wasm?url";

await init({ module_or_path: repoWasmUrl });
```

To show a document read-only, `@paged-media/viewer` is the small package: the renderer
alone, without editing, scripting or introspection. To write an extension,
`@paged-media/plugin-sdk`.

## The `paged` command

```sh
npx paged --help
npx paged get brochure.idml 'swatch[name=Black]'
npx paged set brochure.idml page:#1 itemName Cover -o out.paged
npx paged export brochure.idml -o brochure.pdf
```

The verbs read and write any property core or an installed plugin bundle publishes, run
scripts, and export (`.paged`, `.idml`, `.pdf`).

Every verb exits 0 when it did what it was asked, 1 when a write was refused or a check
failed (an `apply` whose binding did not resolve, a `merge` that made nothing), and 2 for a
usage or input error, so a script or a build step never takes a failed run for a done one.

Text a document sets in a face that is not given is set in **Inter**, which the package
ships (`fonts/Inter.ttf`, SIL Open Font License 1.1 in `fonts/OFL-inter.txt`), the face core's
Rust `paged` bundles: `--font <file.ttf>` names another fallback, `--no-default-font` goes
without one (text no font answers for is then not set, and the run says so). For PDF/X,
`--cmyk-profile <file.icc>` gives the CMYK working space and output intent:

```sh
npx paged export brochure.idml -o print.pdf --pdf-standard pdfx4 --cmyk-profile CoatedFOGRA39.icc
```

`paged` is the program the repository calls
`paged-node` (`apps/cli`), bundled into `dist/paged.js` with its first-party modules and the
third-party code it uses (`dist/THIRD-PARTY-NOTICES.md`), so it needs nothing but this
package: Node 22 or later, or Bun. Its engine is this package's wasm.

### `paged mcp`: the engine for agents

`paged mcp` is an MCP server over stdio (one JSON-RPC message per line), for Claude Desktop,
Claude Code or any MCP client, with nothing deployed:

```json
{
  "mcpServers": {
    "paged": { "command": "npx", "args": ["-y", "@paged-media/paged", "mcp"] }
  }
}
```

It serves the tools of the engine's Rust `paged mcp`, with the same names and schemas: a
library of documents on disk (`--library <dir>`, default `$PAGED_LIBRARY`, else
`~/.paged/library`, the layout the Rust `paged library` writes), each a repository of
versions and branches (`list_documents`, `describe_document`, `read_part`, `history`,
`diff`, `create_branch`, `commit_parts`, `propose_change`, `list_changes`,
`download_link`); the engine run here (`open_document`, `run_script` with `paged.*`
scripts, `render_page` as a PNG, `save_document`); a new document with a blank page of a
given size (`create_document`) and the open document written to a PDF, IDML or `.paged`
file in the library's `exports/` folder (`export_document`); and `lookup_api` over the
capability catalog. An agent's writes land on `agent/<run>/…` branches with provenance, for the
library's owner to merge.

Plugin bundles load only on request, because a bundle is code that runs with the command's
rights: `--plugins <a,b>` loads exactly those (package names or paths), and `--plugins auto`
discovers the ones installed in the current directory. `PAGED_PLUGINS` in the environment
takes the same values. Without either, no bundle is loaded; use `auto` only in a directory
whose packages you trust. The built-in modules (sheet, draw, image, data, …) are part of the editor and are
not on npm, so `apply`, `merge` and `generate`, which need the paged.data module, and
`preflight`, which needs paged.publish's typed preflight, report
that it is not loaded. `package` needs no module: `npx paged package brochure.idml -o
brochure-package --fonts ./fonts` writes InDesign's package folder (the IDML with its links in
`Links/`, the fonts it sets in, `Instructions.txt` and a report; `-o x.zip` for an archive),
and the document as `.paged`, which keeps the module content (a sheet, a drawing, a web frame)
an IDML cannot carry; `--no-paged` leaves it out.
An IDML carries no font binaries, so fonts come from the files `--fonts` names; a face whose
licence restricts embedding is listed in the report and not copied.

## Version

`0.<protocol>.<patch>`: the minor is the engine's wire protocol (`PROTOCOL_VERSION` in
`engine/core/crates/paged-canvas/src/channel.rs`). A release tag `v0.<protocol>.<patch>`
publishes it. It replaces `@paged-media/canvas-wasm` (and the older `introspect-wasm`), which
stay on npm at their last versions, deprecated.

## In the repository

The engine's files are built into the workspace package `engine/core/packages/canvas-wasm`
(private; about a hundred files in the repository import it under that name), and the CLI
lives in `apps/cli`. This directory holds the published package's `package.json`, this
README and the licence files; `bun run build` (`scripts/assemble.mjs`) copies the engine's
built files here, bundles the CLI into `dist/` and writes `THIRD-PARTY-NOTICES.md` (which
needs cargo). Build the engine first:

```sh
moon run core:wasm-pkg
(cd packages/paged && bun run build)
```

Why one package carries the engine and the command line, and why the viewer stays its own:
[PM-0008, amendment 3](https://github.com/paged-media/paged/blob/main/docs/adr/PM-0008-npm-packages-and-release.md).

## Licence

`AGPL-3.0-only OR LicenseRef-PMEL`; see [LICENSE.md](./LICENSE.md). Third-party code keeps
its own licences: `THIRD-PARTY-NOTICES.md` lists the Rust crates in the three wasm modules
with their licence texts (generated from the engine's `Cargo.lock` by
`scripts/third-party-notices.mjs`), and `dist/THIRD-PARTY-NOTICES.md` the JavaScript bundled
into `dist/paged.js`.
