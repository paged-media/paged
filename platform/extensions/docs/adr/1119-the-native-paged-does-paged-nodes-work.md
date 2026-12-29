# ADR 1119 — The native `paged` does what `paged-node` can leave to it

- **Status:** Accepted 2026-12-29 (the owner's decision: native does the work).
- **Amends:** [ADR 324](324-node-cli-over-the-headless-host.md): writing in place and
  `--no-save` (§4), `--cmyk-profile`, `--core`, `--via` and `--option`, the typed PDF route,
  `preflight`, `package`, `paged-node mcp`, and the verbs without plug-ins.
  [PM-0021](../../../../docs/adr/PM-0021-the-native-paged-on-npm.md) §4 and §5.
- **Carries out:** [PM-0026](../../../../docs/adr/PM-0026-one-host-for-every-surface.md) for
  `paged-node`.
- **Scope:** `apps/cli`, `packages/paged/bin/native.js`, plugin-sdk (`HeadlessHost.registerFonts`).

## Context

`paged-node` had its own version of what the native `paged` does: the PDF options, the package
folder, the preflight report, the search for fonts and colour profiles, and an MCP server with a
document library. They answered differently. `export --pages 1` wrote page 2 on one of its two
routes. Its MCP server wrote the shared library without the lock the native one takes, and saved
over a branch that had moved since the document was opened. It found no links and no installed
fonts.

What it has and a native binary cannot have is a host for JavaScript: plug-ins, and scripts that
are Node modules.

## Decision

1. **A verb both programs have is the native one's** unless a plug-in is asked for (`--plugins`,
   `PAGED_PLUGINS`). `paged-node` starts the native `paged` with the same arguments, on the same
   streams, and ends with its exit status. Options and defaults are the native program's; one it
   does not know, it refuses. Where a spelling only `paged-node` had is refused, one more line
   says where the thing went.
2. **With plug-ins, two hosts share the work.** The JavaScript host loads the document and the
   plug-ins do their part: their objects, commands and template fields, and the web frames drawn
   as native items. The native program then writes the `.pdf`, the `.idml`, the package or the
   preflight report from the `.paged` that results, with its own options, which are passed on
   unread. It looks for links and fonts beside the document itself.
3. **A plug-in's own format is its exporter's.** `pdf`, `idml` and `paged` never are.
4. **`mcp` is always `paged mcp`.** It hosts no plug-ins; `--plugins` is refused, and
   `PAGED_PLUGINS` is named on stderr as not used.
5. **A verb writes a file only with `-o`,** as the native commands do. A change that is not
   written says so on stderr.
6. **The JavaScript host sets text in the faces the native program finds.** Where the fallback face
   does not serve the document's text, or an option says where fonts are, `paged fonts` is asked
   which file serves each family and style, and those files are registered with the engine
   (`HeadlessHost.registerFonts`). A plug-in that measures text reads the line breaks the native
   program writes. A document an importer opened is asked about after its import.
7. **The binary has one lookup,** `packages/paged/bin/native.js`, which the `paged` launcher and
   `paged-node` import. Without a binary a verb that needs one fails with exit 2 and the reason.

| Verb | Without plug-ins | With plug-ins |
| --- | --- | --- |
| `get`, `set`, `query`, `invoke`, `describe` | the native command | the JavaScript host, over the plug-ins' objects and commands too |
| `export` | `paged export` | a plug-in's format: its exporter; else `paged export` of the result |
| `preflight`, `package` | the native command | the native command on the document as the plug-ins draw it |
| `template fields`, `fill`, `check` | the native command | native for the engine's fields, the plug-ins for theirs |
| `template kinds`, `ingest` | the JavaScript host | the same |
| `data` | `paged data` | a document's tables, through paged.data |
| `apply`, `merge` | `paged data apply`, `paged data merge` | paged.data's typed commands |
| `mcp` | `paged mcp` | `paged mcp` |
| `create`, `delete`, `batch`, `schema`, `commands`, `run`, `ai`, `ml`, `generate`, `plugins` | the JavaScript host | the same |

The last row stays because the native program has no such command. `generate` plans one document
per record or group; `paged data batch` takes a job that is already planned.

## Consequences

- Removed: `src/mcp/`, `src/pdf.ts`, `src/publish.ts`, the search for fonts in `src/fonts.ts`, and
  the parity spec that held the second MCP server to the first.
- What a user of `paged-node` notices: a write without `-o` no longer changes the file it read;
  the shared verbs answer the native program's text; `--pdf-standard` is `--standard` and
  `--pdf-flattener` is `--flattener`; `package` writes a folder, not a `.zip`; `ai` needs `-o`.
- An option added to `paged export`, `package` or `preflight` works in `paged-node` with
  plug-ins from the next build: the table is read from `cli.json`.
- On a platform with no native binary, `paged-node` runs the verbs of the table's last row and
  the shared ones with plug-ins, and writes no `.pdf`, `.idml` or package.
- The faces are those of the document as it was opened. A family a plug-in or a script sets later
  is in the fallback face until the native program writes the file; so is all of the document's
  text without a native binary, which is said on stderr.
- The tests that need the binary report `unavailable` without one and fail in CI
  (`PAGED_REQUIRE_PAGED_CLI`).
