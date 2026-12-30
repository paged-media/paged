# @paged-media/paged

The paged engine, as wasm-bindgen modules for the browser and Node, and the `paged` command
line: the engine's native program, for macOS, Linux and Windows. One package, three entry
points, each its own wasm module, so a page loads only the one it imports:

| Import                          | What it is                                                                                                                                                                                                                                                                |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@paged-media/paged`            | The editing canvas the editor's render worker runs: the wire types, the document model and WebGPU rendering.                                                                                                                                                              |
| `@paged-media/paged/introspect` | The engine's introspection (`Inspector`): reads a document's scene and properties, and edits it through `apply`, `undo` and `redo`. `@paged-media/paged/introspect/catalog.json` is the static capability catalog; `describeCatalog()` returns the same data at run time. |
| `@paged-media/paged/repo`       | The document repository (`Repository`): a document kept as versions, branches and releases in packs its host stores. It has no engine and no wire.                                                                                                                        |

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
npx paged new --size a4 -o brochure.paged
npx paged export brochure.idml -o brochure.pdf
npx paged render brochure.idml --page 1 --dpi 144 -o page-1.png
npx paged get brochure.idml swatch:Black value
npx paged script brochure.idml retitle.js -o brochure.paged
npx paged inspect brochure.idml --json
```

`paged` is the engine's own command line (`engine/core/crates/paged-cli` in the repository),
compiled for your platform. It opens IDML and `.paged`, and the files of other applications as
documents: PowerPoint, Word, RTF and OpenDocument text, workbooks and CSV, PDF and Illustrator,
HTML, and pictures (`paged --help` lists the extensions; a file is known by its content). It
authors through the `paged.*` scripting API the editor runs, renders what the editor renders
(PNG, JPEG, SVG and more), exports PDF (PDF/X-4, PDF/X-1a and X-3 with transparency flattened,
marks, bookmarks, tagged PDF, comments), IDML, `.paged`, PowerPoint, Word and Excel, packages a
document with its links and fonts, runs the preflight, reads and applies data bindings, fills
templates, answers the engine's diagnostic questions, and serves the engine over MCP
(`paged mcp`) or HTTP (`paged serve`).
`paged --help` lists the commands, `paged <command> --help` a command's options; the
reference is generated from the same command tree (`cli.json`).

It exits 0 when it did what it was asked, 1 on an error or a check that failed (`diff`,
`template check`), and 2 on a usage error, so a script never takes a failed run for a done one.

Text a document sets in a face that is not given is set in **Inter**, which the binary carries:
`--font <file.ttf>` names another fallback, `--no-default-font` goes without one, and
`--fonts <dir|file>` / `--font-family "Name/Style=file"` give the document its faces. For
PDF/X, `--cmyk-profile <file.icc|name>` gives the CMYK working space and output intent:

```sh
npx paged export brochure.idml -o print.pdf --standard pdfx4 --cmyk-profile CoatedFOGRA39.icc
```

`--profile` starts from a set of options: one of the engine's (`press`, `print`, `proof`,
`screen`, …), or a file the editor's Export dialog saved, so the command line writes the PDF
the dialog writes:

```sh
npx paged export brochure.idml -o print.pdf --profile house.json
```

### Any operation, any module's command

`paged invoke` applies one operation: the engine's by its tag, or a module's command by its id.
`paged ops` lists both, with the reason where a command needs the open editor. An argument that
is a file's bytes is written `"@path"`; bytes a command answers go to `--result-out`:

```sh
npx paged ops
npx paged invoke deck.paged alignItems \
  '{"items":[{"kind":"rectangle","id":"u1"},{"kind":"rectangle","id":"u2"}],"align":"left"}' -o aligned.paged
npx paged invoke prices.paged media.paged.data.apply '{"record":0}' -o filled.paged
```

### One package per platform

The binary comes in a package of its own for each platform, which this package lists as
optional dependencies at its own version; the package manager installs the one that matches
your machine, and `paged` (this package's `bin/paged.js`) runs it:

| Platform                      | Package                           |
| ----------------------------- | --------------------------------- |
| macOS on Apple silicon (11+)  | `@paged-media/paged-darwin-arm64` |
| macOS on Intel (11+)          | `@paged-media/paged-darwin-x64`   |
| Linux on arm64 (static, musl) | `@paged-media/paged-linux-arm64`  |
| Linux on x64 (static, musl)   | `@paged-media/paged-linux-x64`    |
| Windows on x64                | `@paged-media/paged-win32-x64`    |

The Linux binaries are statically linked: they run on any distribution, Alpine and
distroless containers included. An install without optional dependencies (`npm
--omit=optional`) has no binary, and `paged` says so; `PAGED_BINARY_PATH=<file>` runs a
`paged` from elsewhere (one built with `cargo build --release -p paged-cli`, on a platform not
in the table).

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

It serves a library of documents on disk (`--library <dir>`, default `$PAGED_LIBRARY`, else
`~/.paged/library`), each a
repository of versions and branches (`list_documents`, `describe_document`, `read_part`,
`history`, `diff`, `create_branch`, `commit_parts`, `propose_change`, `list_changes`,
`download_link`); the engine run here (`open_document`, `run_script` with `paged.*`
scripts, `render_page` as a PNG, `save_document`); a new document with a blank page of a
given size (`create_document`) and the open document written to a PDF, IDML or `.paged` file
in the library's `exports/` folder (`export_document`); and `lookup_api` over the capability
catalog. `--role author|editor|filler|viewer` sets who the agent works as in a template
(default `editor`); only whoever starts the server chooses it. Nothing is fetched from the
network, except pictures of a data apply from an origin named with `--allow-origin`. An agent's
writes land on `agent/<run>/…` branches with provenance, for the library's owner to merge.

`paged library` manages the same library: `import` opens a file into it, `list` shows the
documents and their heads, and `clone`, `pull` and `push` exchange versions with a paged.server
(its token is `$PAGED_SERVER_TOKEN`). Only what the other side lacks travels, and a version
neither side knows of is never overwritten.

## `paged-node`: the Node command line, for plugins

The package also installs `paged-node`, the command line that runs JavaScript, under Node 22 or
later or Bun. It hosts extension bundles written with `@paged-media/plugin-sdk`, on the package's
own wasm engine, and has the verbs that need Node.

```sh
npx paged-node --help
npx paged-node get brochure.idml 'swatch[name=Black]' --plugins ./my-plugin/src/index.ts
npx paged-node invoke brochure.paged com.example.hello.command.report '{}' --plugins ./my-plugin/src/index.ts
npx paged-node export brochure.paged -o brochure.pdf --plugins ./my-plugin/src/index.ts
npx paged-node run brochure.paged ./script.mjs -o changed.paged
npx paged-node ai brochure.idml "set the title in the brand colour" -o out.paged   # needs ANTHROPIC_API_KEY
```

What `paged` can do too, `paged` does. Without a plug-in, `paged-node export`, `get`, `set`,
`query`, `invoke`, `preflight`, `package`, `template`, `data`, `describe` and `mcp` run the native
command of that name with the same arguments (`apply` and `merge` are `paged data apply` and
`paged data merge`). With one, the bundle works on the document in Node, and the native program
writes the PDF, the IDML, the package or the preflight report from the result; a format of the
bundle's own is written by the bundle. `mcp` is `paged mcp` in both cases. A verb writes a file
only with `-o`.

Plugin bundles load only on request, because a bundle is code that runs with the command's
rights: `--plugins <a,b>` loads exactly those (names of installed packages, or paths of module files), and `--plugins auto`
discovers the ones installed in the current directory. `PAGED_PLUGINS` in the environment
takes the same values. Without either, no bundle is loaded; use `auto` only in a directory
whose packages you trust.

Only `paged-node` has `create`, `delete`, `batch`, `schema` and `commands` (any object core or a
loaded bundle publishes), `run` (a Node module against the document), `ai` (Claude edits), `ml`
(the local image model), `generate` and `plugins`. One of these, or `--plugins`, given to `paged`
is a usage error that names `paged-node`.

The built-in modules (sheet, draw, image, data, …) are part of the editor and are not on npm.
`paged-node generate`, which needs the paged.data module, reports that it is not loaded; `paged
data` applies and merges data without it.

## Version

`0.<protocol>.<patch>`: the minor is the engine's wire protocol (`PROTOCOL_VERSION` in
`engine/core/crates/paged-canvas/src/channel.rs`). A release tag `v0.<protocol>.<patch>`
publishes it, with the five platform packages at the same version; `paged --version` prints
it. It replaces `@paged-media/canvas-wasm` (and the older `introspect-wasm`), which stay on
npm at their last versions, deprecated.

## In the repository

The engine's files are built into the workspace package `engine/core/packages/canvas-wasm`
(private; about a hundred files in the repository import it under that name), and the Node
CLI lives in `apps/cli`. This directory holds the published package's `package.json`, this
README, the licence files, `bin/` (the launcher of the native binary and its lookup) and
`scripts/`; `bun run build` (`scripts/assemble.mjs`) copies the engine's built files here,
bundles the Node CLI into `dist/` and writes `THIRD-PARTY-NOTICES.md` (which needs cargo).
Build the engine first:

```sh
moon run core:wasm-pkg
(cd packages/paged && bun run build)
```

The platform packages are `packages/paged-<platform>`. The release builds their binaries on a
runner of each platform (`.github/workflows/paged-binaries.yml`) and
`scripts/assemble-platforms.mjs` puts them in place; the table of platforms is
`scripts/platforms.mjs`.

Why one package carries the engine and the command line, and why the viewer stays its own:
[PM-0008, amendment 3](https://github.com/paged-media/paged/blob/main/docs/adr/PM-0008-npm-packages-and-release.md);
why `paged` is the native program, in one package per platform:
[PM-0021](https://github.com/paged-media/paged/blob/main/docs/adr/PM-0021-the-native-paged-on-npm.md).

## Licence

`AGPL-3.0-only OR LicenseRef-PMEL`; see [LICENSE.md](./LICENSE.md). Third-party code keeps
its own licences: `THIRD-PARTY-NOTICES.md` lists the Rust crates in the three wasm modules
with their licence texts (generated from the engine's `Cargo.lock` by
`scripts/third-party-notices.mjs`), `dist/THIRD-PARTY-NOTICES.md` the JavaScript bundled
into `dist/paged-node.js`, and each platform package's `THIRD-PARTY-NOTICES.md` the crates its
binary is built from.
