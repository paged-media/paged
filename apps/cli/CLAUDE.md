# CLAUDE.md — apps/cli (paged-node)

`apps/cli` of the monorepo `paged-media/paged`: the command line that hosts JavaScript plug-ins
(`@paged-media/cli`, private; bin `paged-node`). On npm it ships as the `paged-node` bin of
`@paged-media/paged`, bundled by `scripts/bundle.mjs`, beside the package's `paged`, the engine's
native Rust CLI (PM-0008, amendment 3; PM-0021). Its decision records are ADR 324 with its
amendments and ADR 1119, in `platform/extensions/docs/adr`.

## Rules

- **The native `paged` does the work both can do** (PM-0026, ADR 1119). A verb whose row has
  `native` runs there with the same arguments when no plug-in is asked for (`src/native.ts`).
  With plug-ins the JavaScript host loads the document and lets them do their part, and the
  native program writes the `.pdf`, the `.idml`, the package or the report from the `.paged` that
  results. Never write a second one here: no PDF options, package, preflight, link or font
  search, colour profile or MCP server.
- An option of the native program is passed on unread. The table of them is read from
  `engine/core/crates/paged-cli/cli.json` at build time (`src/native-options.ts`, a Bun macro).
- The JavaScript host sets text in the files `paged fonts` names for the document
  (`src/fonts.ts`), so a plug-in reads the native program's line breaks.
- The binary has one lookup, `packages/paged/bin/native.js`, shared with the `paged` launcher.
- What runs here and nowhere else: the plug-ins' objects, typed commands, exporters and template
  fields; the object-model verbs (`create`, `delete`, `batch`, `schema`, `commands`); `run`,
  `ai`, `ml`, `generate`, `plugins`.
- A verb writes a file only with `-o`.
- **Plugin bundles load only on request** (`src/plugins.ts`): none by default,
  `--plugins a,b`, `--plugins auto`, or `PAGED_PLUGINS`. A bundle is code that runs with the
  caller's rights; do not bring back loading by directory.
- The bin is `paged-node`, in the repository and on npm, so it never shadows the engine's
  Rust `paged`.
- The verbs come from one table (`src/verbs.ts`), which also generates `--help`. A verb the
  native `paged` does not have is in the launcher's `NODE_ONLY` list
  (`packages/paged/bin/paged.js`), so `paged <verb>` names `paged-node`;
  `test/npm-bundle.spec.ts` fails until the two agree.

## Commands

```bash
bun run typecheck && bun run test    # in apps/cli; the tests need the engine wasm (moon run core:wasm-pkg)
PAGED_BINARY_PATH=<paged> bun run test   # with the native paged; without it those tests are `unavailable`
bun run build                        # dist/bin.js, the paged-node bin
moon run cli:test
(cd ../../packages/paged && bun run build)   # the published package, assembled
```
