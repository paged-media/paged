# Architecture decision records

Decisions that span the repository are recorded here as `PM-NNNN`. A decision that belongs to
one component stays with it, in that component's `docs/adr/`, numbered in the range it has
always used:

| Range | Component |
|---|---|
| 001–035 | from before the split, kept with the component that owns them |
| 100–199 | `engine/core` |
| 200–299 | `apps/editor` |
| 300–349 | `platform/extensions` |
| 350–749 | `modules/*` |
| 950–999 | `apps/server` |
| 1000–1099 | `engine/core` (from 2026-10-22, PM-0012; its records 200–209 keep their numbers) |
| 1100–1199 | `platform/extensions` (from 2026-10-30, PM-0016) |
| 1200–1299 | `apps/editor` (from 2026-11-13, PM-0019; its records 300–315, written in the extensions' range, keep their numbers) |
| 1300–1399 | `engine/core` (from 2026-11-13, PM-0020) |
| 1400–1499 | `apps/editor` (once 1200–1299 is full, PM-0025) |
| 1500–1599 | `engine/core` (once 1300–1399 is full, PM-0025) |
| 1600–1699 | `engine/core` (once 1500–1599 is full, PM-0027) |
| 1700–1749 | `modules/sheet` (once 500–549 is full, PM-0027) |
| 1750–1799 | `modules/image` (once 450–499 is full, PM-0027) |

## Numbers used twice

25 numbers name a record in two components. They were given out before the ranges above were
kept apart, the records keep their numbers, and a citation tells them apart by directory
(`engine/core` ADR 204, `apps/editor` ADR 204):

| Numbers | Components | Record |
|---|---|---|
| 200–209 (10) | `apps/editor` and `engine/core` | [PM-0012](PM-0012-engine-adr-range.md) |
| 300, 301, 303–315 (15) | `apps/editor` and `platform/extensions` | [PM-0019](PM-0019-editor-adr-range.md) |

No number is used twice inside one component. `node tooling/docs/adr-numbers.mjs` lists them
(`--list`) and fails on any other collision; it found these 25 on 2026-11-28. It runs by hand:
no workflow calls it yet.

A PM record may supersede or amend a component record; it names it, and the component record
keeps its text.

| Record | Decision |
|---|---|
| [PM-0001](PM-0001-scope-home-and-licence.md) | Scope, home and licence: one public repository, AGPL-3.0-only OR PMEL |
| [PM-0002](PM-0002-built-ins-and-extensions.md) | Built-in modules share internal code; extensions see only the public contract (amended by PM-0014, PM-0015 and PM-0017) |
| [PM-0003](PM-0003-one-lint-config.md) | One root lint config: bun lint, with the import boundaries and the Rules of React enforced |
| [PM-0005](PM-0005-workspace-policy.md) | Separate Cargo workspaces, one JS workspace, the IDML crates in the engine (amended by PM-0017: one workspace, gated on a spike) |
| [PM-0006](PM-0006-proto-moon-mcp.md) | proto, Moon and the Moon MCP server |
| [PM-0008](PM-0008-npm-packages-and-release.md) | Four public npm packages, one release workflow; three since amendment 3 (viewer, paged, plugin-sdk), four since PM-0013, nine since PM-0021 (the five platform packages of the native `paged`) |
| [PM-0010](PM-0010-history-import.md) | The repository was assembled from twelve repositories, with their history |
| [PM-0011](PM-0011-dependency-updates-and-supply-chain.md) | Dependency updates by Renovate; licences and advisories checked daily over every workspace |
| [PM-0012](PM-0012-engine-adr-range.md) | The engine's records continue at 1000–1099; its 200–209 keep their numbers |
| [PM-0013](PM-0013-editor-package.md) | A fourth public package, `@paged-media/editor`: the editor bundled, the engine from `@paged-media/paged`, React a peer |
| [PM-0014](PM-0014-capability-layering.md) | A capability lives at the lowest layer every consumer can reach; modules may path-depend on engine crates (amended 2026-10-25: DrawingML geometry in `platform/shared/dml-geom`; 2026-11-01: placement by genericity alone, PM-0017) |
| [PM-0015](PM-0015-data-and-actions-are-platform-layers.md) | Data and actions are platform layers: bindings in the engine, `data@1` and `actions@1`, Turso replaces DuckDB, one script interpreter (amended 2026-11-01: PM-0017; 2026-12-12: composition is the engine's, PM-0023) |
| [PM-0016](PM-0016-extensions-adr-range.md) | The extensions' records continue at 1100–1199; 300–349 keep their numbers |
| [PM-0017](PM-0017-built-ins-are-part-of-the-core.md) | The built-in modules are part of the core: one build, modules stay; isolation ends; one workspace gated on a spike (amends PM-0002, PM-0005, PM-0014) |
| [PM-0018](PM-0018-document-properties-as-a-label.md) | Imported OOXML document properties (core/app) travel as the document label `x-paged:core.docprops`; no model field; parts untouched on save |
| [PM-0019](PM-0019-editor-adr-range.md) | The editor's records continue at 1200–1299; its 200–299 and 300–315 keep their numbers (300, 301 and 303–315 collide with the extensions' and are told apart by directory) |
| [PM-0020](PM-0020-engine-adr-range.md) | The engine's records continue at 1300–1399; the unused numbers inside 1000–1099 stay unused |
| [PM-0021](PM-0021-the-native-paged-on-npm.md) | `paged` on npm is the engine's native Rust CLI, one optional package per platform (darwin arm64/x64, linux arm64/x64 static musl, win32 x64) run by a launcher; the Node CLI ships beside it as `paged-node` (amends PM-0008 and extensions ADR 324) |
| [PM-0022](PM-0022-indesign-server-compatibility.md) | paged serves InDesign Server's clients and scripts (SOAP, ExtendScript, UXP, the cloud REST surface) as an adapter (`paged-compat-ids-*`) on a generic core (document host, server runtime, jobs, export profiles) that never depends on it; IDML only, no Adobe files, coverage measured by use, InDesign desktop as the oracle |
| [PM-0023](PM-0023-a-publication-is-reproducible-without-the-editor.md) | A publication is reproducible without the editor: one recipe in labels, record scope and keys as engine types, candidates in a sandbox written by one writer, composition (merge, flow, repeat page, repeat group) as one host operation, data rules and the contract in the one preflight report, sign-off as a repository release, staged production runs (amends PM-0015) |
| [PM-0024](PM-0024-paged-for-macos.md) | Paged for macOS: one universal Electron app with the editor's production build at `app://paged/` (its own `_headers`, no preload) and the native `paged` in `Contents/Helpers`, signed, notarized and attached to each stable release as `Paged-mac-universal.zip`, which also feeds its updates (update.electronjs.org); its scheme, host and bundle id are a stored-data contract |
| [PM-0025](PM-0025-direct-layout-adr-ranges.md) | The editor's records continue at 1400–1499 once 1200–1299 is full, the engine's at 1500–1599 once 1300–1399 is full (the Direct Layout programme, editor ADR 1247) |
| [PM-0026](PM-0026-one-host-for-every-surface.md) | One application host (`paged-host`) for every surface: a surface maps names onto it, options have one type, a missing capability is said, and a capability × surface table is checked |
| [PM-0027](PM-0027-solo-applications-adr-ranges.md) | The engine's records continue at 1600–1699, Sheet's at 1700–1749 and Image's at 1750–1799, each once its range is full |
