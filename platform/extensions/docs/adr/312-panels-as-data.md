# ADR 312 — Panels cross the boundary as data: a schema plus bindings, no expression language

- **Status:** Accepted. Recorded retroactively on 2026-10-02 from the code at `d90f727`.
- **Scope:** `packages/plugin-api/src/panel-schema.ts`, the `contribute.schemaPanel` and
  `bindings` members of `BundleHost`, `packages/plugin-sdk/src/schema-panel.tsx`

## Context

A panel registered through `contribute.panel` carries a React component. `DESIGN.md`
section 6 lists what could not be sent to a plugin running in another realm, and that
component is one of three such members: "v0 exception (expert-leaf escape hatch, same-realm
only)" (`DESIGN.md:682-695`).

A declarative panel needs a way to show, hide and disable rows. An earlier concept used
conditional expressions (`visibleWhen`, `enabledWhen`). `DESIGN.md:855-862` records that
this was "*rejected by design*: the editor catalog's binding ceiling is
`literal | selectionProperty` (+ coerce) — no expression language, and the SDK must not
fork one".

## Decision

A bundle can register a panel as data: a `PanelSchema` of sections and rows that name
widgets from the editor's catalog, through `contribute.schemaPanel`. Whatever changes at
run time is a named value the bundle publishes through `host.bindings`; the host looks the
name up and evaluates nothing.

- A row's `visible` and `enabled`, and a section's `visible`, are a `SchemaGate`:
  `boolean | { bind, negate? }`. `resolveGate` gives `true` for an absent gate, a literal as
  it is, and `Boolean(lookup(bind))`, inverted under `negate`; an unpublished name is `false`.
- A widget's `value` is a `WidgetValueBinding`: a `literal`, or a `selectionProperty` with
  one property path. It cannot be a published binding.
- A list row (the `paged.list` widget) takes its items from a named document collection or
  a published array. A row action dispatches a command or writes one property path.
- `host.bindings` is a per-bundle in-memory map with `publish`, `get`, `delete` and
  `onDidChange`. The schema door is gated like `contribute.panel`: the namespace rule, then
  the id must be in `contributes.panels[]`.
- The adapter turns the schema into a registry panel whose component delegates to a
  renderer the host application injects. With no renderer it registers a placeholder that
  says the panel "needs a host renderer", and `supports("schemaPanel.renderer@1")` is false.

## Evidence

- `packages/plugin-api/src/panel-schema.ts:84-119`, `:218-293` — value binding, binding
  reference, gate; rows, sections, the schema and the contribution
- `packages/plugin-api/src/panel-schema.ts:153-207` — list items, row actions, the list spec
- `packages/plugin-sdk/src/schema-panel.tsx:74-82`, `:85-120` — `resolveGate`; the component
  and the placeholder
- `packages/plugin-sdk/src/host-impl.ts:1269-1310`, `:2341-2361`, `:3109-3111` — the door;
  the bindings store; the renderer flag
- `packages/plugin-api/src/host.ts:1539-1553` — `BindingsSurface`
- `DESIGN.md:682-695`, `:859-866`, `:931-956` — the clonability table; the rejection; the limits
- `editor: apps/canvas/src/main.tsx:1266` — the editor injects its renderer
- `plugin-draw: packages/draw-bundle/src/activate.ts:193-195` — two schema panels registered

## Alternatives considered

A conditional binding language in the schema: rejected as quoted above. Binding a widget's
value to a published value: `DESIGN.md:944-948` leaves it as "a possible v2, not v1",
because the present rule "keeps every WRITE on the typed property door".

## Consequences

Conditional logic lives in the plugin. A gate cannot say `x && !y`; the bundle computes the
boolean and publishes it under a name (`packages/plugin-api/src/panel-schema.ts:60-63`). A
schema and its bindings are plain data, which the file header calls "the panel/overlay
ISOLATE EXIT the trust line needs" (`packages/plugin-api/src/panel-schema.ts:46-52`).
`DESIGN.md:949-952` describes an isolated host as "a SECOND `SchemaPanelRenderer`
implementation, not a contract change"; this repository declares the `SchemaPanelRenderer`
type (`packages/plugin-api/src/panel-schema.ts:321`) and contains no implementation of it;
the one the editor injects is in-process React.

The widget ids of the editor's catalog become part of what a bundle depends on. An unknown
id renders a placeholder (`packages/plugin-api/src/panel-schema.ts:219-221`). The value
binding type is a hand-written mirror of the editor's catalog binding
(`packages/plugin-api/src/panel-schema.ts:76-82`); the editor asserts at compile time that
its renderer fits the contract type (`editor: apps/canvas/src/main.tsx:130-136`).

React panels remain and are the common case. Of the shipped bundles only plugin-draw
registers schema panels, for two of its ten panels; its other eight and every panel of
plugin-web, plugin-image, plugin-sheets, plugin-data and plugin-doc are React components
registered through `contribute.panel`.

A comment contradicts the code: `packages/plugin-api/src/panel-schema.ts:262-266` says a
schema is registered "through `contribute.panel` exactly like a React `PanelContribution`";
the door is the separate `contribute.schemaPanel`.

## Amendment 2026-12-18 — schema v1.3, the renderer v2

Direct Layout's module panels (editor ADR 1248; studies 24.01–31.04 and 23.03–23.04) asked
for more than a column of controls, and the schema grew by data only (plugin-sdk
0.74.3-canary.167, API 0.2.611). The row union is unchanged: the new rows are widget rows
and the new presentations are fields of the property row, so a renderer that predates them
still discriminates every row.

- Panel: `header` (a sticky identity — title, detail, scope — each text written or read off a
  published binding, `SchemaText`), `arrange` (changed-first order, a Changed / All switch,
  a panel search over titles, labels, paths and `terms`).
- Section: `id`, `detail`, `defaultOpen`, and the `changed` / `active` gates the arrangement
  reads. A collapsible section is a disclosure whose closed heading says its values and how
  many are bound to data.
- List: `search`, `filter` (one field, segments), an action's `primary` gate (Enter runs it).
  Every list moves its highlight with the arrows, moves a row with Alt+Arrow and Enter (one
  announcement, the focus kept on the moved row) and cancels with Escape.
- Rows: `paged.command` (a button that runs a registered command; an optional whole-number
  input refused outside `min`…`max`, the range said), `paged.label` / `paged.readout` with a
  `text`; on a property row `readOnly`, `time` (stored and shown units, ms to s keeps every
  millisecond), `never` (a nullable number whose null reads as a word and has its own switch,
  not 0) and `style: "thumbnails"` over a published list of `SchemaChoice`.

Conditions stay names the bundle publishes, never expressions: every new gate and every
`{ bind }` is a lookup. `validatePanelSchema` checks the new fields against the kind's
schema (a `time` or `never` row is a number, a `never` row is nullable).

## Related

- [ADR 300](300-type-only-contract.md), [ADR 319](319-trust-line.md) — why data, not components, is the direction; the boundary this is meant to survive
- [ADR 305](305-doors-always-present.md) — the door exists without a renderer; `supports()` reports it
- [ADR 204](https://github.com/paged-media/editor/blob/main/docs/adr/204-declarative-property-panels.md) — the editor's catalogue and its binding ceiling
- [ADR 023](https://github.com/paged-media/editor/blob/main/docs/adr/023-shared-panels-binding-providers.md) — a later, separate mechanism: host-owned panels fed by plugins
