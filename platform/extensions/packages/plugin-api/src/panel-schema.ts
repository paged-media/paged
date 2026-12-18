/*
 * This file is part of paged (https://paged.media).
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// The declarative panel SCHEMA (W3.1 — closes plugin-draw B-01).
//
// B-01 recorded that the concept paper's `visibleWhen`/`enabledWhen`
// CONDITIONAL BINDING LANGUAGE is rejected by design: the editor
// catalog's binding ceiling is `literal | selectionProperty` (no
// expression language). The resolution direction it pointed at —
// "derived bound values from plugin state + expert leaves, not
// conditionals" — is what this file makes a contract.
//
// THE MECHANISM, in one breath:
//   · a `PanelSchema` is pure data (sections → rows → widgets) drawn
//     from the EXISTING catalog vocabulary — the same primitive leaf
//     ids the editor's `registerBuiltInCatalogEntries` already ships;
//   · a row's WIDGET `value` binding stays on the binding ceiling
//     (`Binding`, mirrored below from the catalog) — `literal |
//     selectionProperty`, UNCHANGED;
//   · DYNAMIC visibility / enablement comes from a `BindingRef`
//     (`{ bind: "name" }`) that names a reactive value the PLUGIN
//     publishes through the new `host.bindings` door (see host.ts
//     `BindingsSurface`). The host does a LOOKUP of that named value
//     at render time and re-renders the row when it changes. There is
//     NO expression to evaluate — the plugin computes the boolean in
//     its own realm (from tool state, selection, anything) and
//     publishes the RESULT. That is the whole point: the binding
//     ceiling stays; conditional logic lives in the plugin, not in a
//     host DSL.
//
// THE TRUST-LINE PAYOFF: a schema panel carries NO React component
// across the boundary (unlike `PanelContribution.component`). It is
// `structuredClone`-able data + named reactive values, so it is the
// panel/overlay ISOLATE EXIT the trust line needs (DESIGN.md §6: the
// panel React component is the one knowingly-non-clonable member; a
// schema panel removes it). Expert-leaf React stays the escape hatch
// for genuinely custom UI — SAME-REALM ONLY, by definition.
//
// HONEST LIMITS (recorded in DESIGN.md §12 + B-01 closure):
//   · the row widget set is the curated catalog leaves — no custom
//     CANVASES (a bespoke on-canvas widget stays an expert leaf).
//     SCHEMA v1.1 lifted the "no LISTS" half of this limit: the
//     catalog grew a `paged.list` leaf, so `PanelSchemaRow.list`
//     below carries a `SchemaListSpec` (see DESIGN.md §12.6);
//   · binding evaluation is a host-side LOOKUP keyed by name, never an
//     expression language (`{bind:"x"}` reads value `x`; it cannot say
//     `x && !y`, `strokeType == "dashed"`, etc. — the plugin publishes
//     the already-combined boolean);
//   · `value` bindings still resolve only against the SELECTION
//     (`selectionProperty`) or a `literal` — a widget cannot bind its
//     value to a published `bindings` value in v1 (visibility/enabled
//     can; value can't — that keeps writes on the typed property door).

import type { ComponentType } from "react";

import type { BindingsSurface } from "./host.js";
import type {
  Address,
  PropertyPathName,
  Selector,
  StructEdit,
} from "./object-model.js";
import type { PropertyPath, Value } from "./wire.js";

// ---------------------------------------------------------------- value binding
//
// MIRRORED from `@paged-media/catalog` `Binding` so the contract is
// self-contained (plugin-api must not import the private editor's
// catalog package). The shapes are kept structurally identical — the
// editor's SchemaPanelRenderer maps a `WidgetValueBinding` 1:1 onto a
// catalog `Binding`, and a compat assertion guards the drift. This is
// the §11.5 binding CEILING, unchanged: literal or one typed
// selection-property path, with an optional unit coercion.

export type WidgetValueBinding =
  | { kind: "literal"; value: Value }
  | {
      kind: "selectionProperty";
      /** Which selection surface to address (defaults to `"element"`). */
      scope?: "element" | "content";
      /** The PropertyPath the widget reads from + commits to. */
      path: PropertyPath;
      /** Optional unit coercion on read + write (`pt` / `px` / `%`). */
      coerce?: "pt" | "px" | "%";
    };

// ---------------------------------------------------------------- binding ref
//
// A reference to a NAMED reactive value the plugin publishes through
// `host.bindings.publish(name, value)`. Used for a row's `visible` /
// `enabled` gates (and a section's). The host LOOKS IT UP — it does
// not evaluate it. `negate` is the ONE sanctioned transform (a NOT),
// because publishing both `x` and `!x` is wasteful and a single
// boolean inversion is not an expression language. Anything richer
// (AND / OR / comparisons) is computed by the plugin and published as
// its own named boolean.

export interface BindingRef {
  /** The published binding name to look up (`host.bindings.publish`). */
  bind: string;
  /** Invert the looked-up boolean. The only transform — NOT a DSL. */
  negate?: boolean;
}

/** A visibility / enablement gate: either a static literal or a
 *  lookup of a published plugin binding. Absent = always shown /
 *  enabled. A non-boolean published value is coerced with `Boolean()`
 *  (and a missing name reads as `false` — a visible seam, never a
 *  throw). */
export type SchemaGate = boolean | BindingRef;

// ------------------------------------------------- schema v1.3: renderer v2
//
// What a panel SHOWS beyond its fields: who it edits (a sticky header),
// a line read off the plugin's state, a number a control checks against.
// Each is the same LOOKUP a gate is — a literal, or a published binding's
// value by name, re-read when the plugin publishes it — never an
// expression.

/** Text a schema shows: as written, or the string a published binding
 *  holds (re-read when it changes). A missing or non-string binding shows
 *  nothing. */
export type SchemaText = string | { bind: string };

/** A number a schema names: as written, or the number a published binding
 *  holds. A missing or non-numeric binding imposes nothing. */
export type SchemaNumber = number | { bind: string };

// ---------------------------------------------------------------- lists
//
// SCHEMA v1.1 — the COLLECTION tier (B-01 list widget + the G3
// apply-entity write). §12.4 recorded "no lists" as a v1 honest limit:
// layer/style lists stayed expert-leaf React because the curated
// primitive leaves had no list. The editor has since GROWN one (the
// `paged.list` leaf + the schema-list demo panel), so the contract
// adopts it — the same "when the catalog grows it, not invent a rival"
// rule §12 was built on. See DESIGN.md §12.6.
//
// Every member below is ADDITIVE and OPTIONAL: a v1 schema (scalar rows
// only) is unchanged and still renders, and the widened row stays
// structurally identical to the editor's mirror
// (`shell/src/catalog/schema-panel-types.ts`), so the editor's
// injection-seam assert (apps/canvas `main.tsx`
// `_AssertSchemaRenderer`) keeps its teeth — the contract's
// `SchemaPanelRendererProps` must stay assignable to the shell's.
//
// The binding CEILING is untouched. A list does not evaluate anything:
// its rows come from a named collection or a published array, and its
// actions either dispatch a registered command or write ONE typed
// PropertyPath through the same mutation door the scalar widgets
// commit on. No expression language enters here either.

/** Where a `list` row's items come from. Two sources, mirroring the
 *  two live-collection lanes the host already has:
 *    · `documentCollection` — a named engine collection (the same
 *      `host.document.collection(name)` lane the editor's own panels
 *      read);
 *    · `binding` — an ARRAY the plugin publishes through
 *      `host.bindings.publish(name, rows)` (the §12.2 published-
 *      bindings door, now carrying rows instead of a boolean). */
export type WidgetCollectionBinding =
  | { kind: "documentCollection"; collection: string }
  | { kind: "binding"; bind: string };

/** G3 — a schema row ACTION. Either dispatches a registered command
 *  with the row id as payload, or the `applyEntity` write kind: apply
 *  the row's entity id (style / swatch self-id) to the current
 *  selection through the SAME `setElementProperty` mutation channel the
 *  scalar widgets commit on. `valueType` picks the wire payload
 *  (`text` for applied-style paths, `colorRef` for swatch/gradient
 *  paths) — the collection-select leaf's convention. Note the ceiling
 *  holds: an action writes ONE typed PropertyPath, it does not compute. */
export type SchemaRowAction =
  | { kind: "command"; command: string }
  | {
      kind: "applyEntity";
      /** Selection surface to write to (defaults to `"element"`). */
      scope?: "element" | "content";
      /** The applied-entity PropertyPath (e.g. `frameFillColor`,
       *  `appliedParagraphStyle`). */
      path: PropertyPath;
      /** Wire payload variant; defaults to `"text"`. */
      valueType?: "text" | "colorRef";
    };

/** One per-row action button on a `list` widget. */
export interface SchemaListAction {
  /** Button label (sentence case, no emoji — brand content rules). */
  label: string;
  action: SchemaRowAction;
  /** Gate the button on a published binding (absent = enabled;
   *  `applyEntity` actions additionally disable while the target
   *  selection is empty — the honest no-write-path rule). */
  enabled?: SchemaGate;
  /** SCHEMA v1.3 — the action Enter runs on the highlighted row. The
   *  first action whose gate holds is the list's primary one (a panel
   *  whose target the user switches publishes which one that is); no
   *  primary action = Enter only selects. */
  primary?: SchemaGate;
}

/** SCHEMA v1.3 — a search field above a `list`: it narrows the rows to
 *  those whose label, secondary line or one of `fields` contains the
 *  words typed (case and accents ignored). The selection stays; a
 *  selected row the search hides is still the selected one. */
export interface SchemaListSearch {
  /** The field's placeholder ("Find a definition"). */
  placeholder: string;
  /** More dot-paths a row matches by (its source, its technical name). */
  fields?: readonly string[];
}

/** SCHEMA v1.3 — one-of filter segments above a `list` ("All · Repeats ·
 *  Blends"): a row shows when its `field` equals the chosen value. */
export interface SchemaListFilter {
  /** Dot-path into a row compared with the chosen value. */
  field: string;
  /** The filter's accessible name ("Type"). */
  label: string;
  /** The label of the segment that shows every row ("All"). */
  all: string;
  options: readonly { value: string; label: string }[];
}

/** The `list` widget spec (widget id `paged.list`). Renders rows from a
 *  collection binding; publishes the clicked row's id back through
 *  `selectionBinding` so other rows/sections can gate on it — which is
 *  how a list participates in §12.2 without a DSL. */
export interface SchemaListSpec {
  items: WidgetCollectionBinding;
  /** Dot-path into a row object for the primary label ("name"). */
  labelField: string;
  /** Optional secondary line (mono), e.g. "kind". */
  secondaryField?: string;
  /** Dot-path carrying the row's stable id; defaults to "selfId" (the
   *  summary-shape convention every document collection uses). */
  idField?: string;
  /** Published binding name that receives the selected row id on click
   *  (string). Absent = the list keeps private selection. */
  selectionBinding?: string;
  /** Per-row action buttons. */
  actions?: SchemaListAction[];
  /** SCHEMA v1.3 — a search field over the rows. */
  search?: SchemaListSearch;
  /** SCHEMA v1.3 — filter segments over one row field. */
  filter?: SchemaListFilter;
}

// ---------------------------------------------------------------- rows
//
// A row names a catalog WIDGET id (one of the curated primitive leaves
// — `paged.input.length`, `paged.input.color-swatch`,
// `paged.input.toggle-group`, `paged.readout`, …), supplies the static
// `props` that leaf accepts (label, options, …), and optionally a
// `value` binding. The row's `visible`/`enabled` gates are the dynamic
// surface — driven by published plugin bindings.

// ------------------------------------------------------------ property rows
//
// THE PROPERTY ROW — the OBJECT-MODEL field (ADR 323, object-model design §4
// "Panels"). A plugin declares WHICH property of WHICH object a row edits
// — `{ field: "property", address, path }` — and the host renders it with
// its ONE schema-driven `PropertyField` over `host.objects`:
//
//   · the widget comes from the path's schema row (`host.objects.schema`):
//     a plugin declares fields, never widgets;
//   · reads and writes go through `host.objects` — a commit is one
//     `batch` = one undo step, whatever the owner (core or a plugin);
//   · every such field gets "Bind to data…" and the bound badge for free.
//
// The binding CEILING still holds: the address is a LOOKUP (the selection,
// a selector the registry resolves, or a published binding the plugin
// computed) — never an expression.

/**
 * Which object(s) a property row edits.
 *   · `"selection"` — the selected objects. With `kind` set, the objects of
 *     that kind HOSTED by each selected object (`<selected> > <kind>`):
 *     the web frame of a selected text frame, the layers of a selected
 *     image frame.
 *   · a selector string (ADR 131) — every address it selects, re-resolved
 *     when the object model changes. Also the durable "Bind to data…"
 *     target, so prefer a name/label selector over a raw session address.
 *   · `{ bind }` — an address, or a list of addresses, the plugin publishes
 *     through `host.bindings.publish(name, …)` (its active layer, the cell
 *     under the cursor). Absent / empty = no target (the field disables).
 *   · `{ addresses }` — explicit addresses, as given.
 */
export type PropertyFieldAddress =
  "selection" | Selector | { bind: string } | { addresses: readonly Address[] };

/** How a property row presents an `enum` (or a text row offering a
 *  collection): the host picks from the schema row otherwise. */
export type PropertyFieldStyle = "select" | "segments" | "collection";

/** One option override for a `select` / `segments` presentation (labels
 *  for enum members; the member list still comes from the schema). */
export interface PropertyFieldOption {
  value: string;
  label?: string;
  icon?: string;
}

/** One sub-field a property row shows of a STRUCT value (or of each
 *  struct item of a list): `field` is the struct field's name; the widget
 *  comes from that field's value type, like a row's comes from its schema
 *  row. A bare string is `{ field }`. */
export interface PropertySubField {
  field: string;
  label?: string;
  style?: PropertyFieldStyle;
  options?: readonly PropertyFieldOption[];
  /** Leaf chrome passthrough. */
  props?: Record<string, unknown>;
}

/**
 * How a property row presents a LIST value (`{ kind: "list", of }`): an
 * appearance stack's fills, a gradient's stops. Every edit the host
 * offers is a {@link ListEdit} the SDK lowers to `set` ops (one batch, one
 * undo step) — `planValueEdit` / `editValue` in plugin-sdk.
 */
export interface PropertyListPresentation {
  /** Struct items: the fields each item shows, in order. Absent = every
   *  declared field of the item struct. Scalar items show one widget. */
  fields?: readonly (string | PropertySubField)[];
  /** The item field whose value titles an item (`name`, `stopColor`). */
  itemLabel?: string;
  /** Offer add / remove / reorder. Each defaults to `true` on a
   *  read-write row; `add` also stops at the type's `maxItems`. */
  add?: boolean;
  remove?: boolean;
  reorder?: boolean;
  /** List the LAST item first (a stack painted bottom → top reads
   *  top-first, like a layers panel). Indices in the edits stay value
   *  indices. Default `false`. */
  reversed?: boolean;
  /** The item `add` inserts. Absent = the item type's default
   *  (`defaultValueOf`: struct field defaults, the first enum member,
   *  0, "", false, []). Must satisfy the item type. */
  newItem?: unknown;
}

/** The property row (the property row). Mutually exclusive with `widget`: a
 *  row is EITHER a catalog widget OR an object-model property field. */
export interface PanelSchemaPropertyRow {
  field: "property";
  /** The object(s) the field edits — see {@link PropertyFieldAddress}. */
  address: PropertyFieldAddress;
  /** The ADR 132 path on the target's kind (`opacity`, `blendMode`,
   *  `points[0].anchor`). */
  path: PropertyPathName;
  /** The qualified kind (`plugin:<id>/<kind>`, or a core kind) whose
   *  schema row types the field. Required with `address: "selection"`
   *  for plugin objects (it scopes the selection to that kind); otherwise
   *  it lets the field show its widget before any target resolves. */
  kind?: string;
  /** Row label (sentence case). Absent = the schema row's `title`, then
   *  the path. */
  label?: string;
  /** SCHEMA v1.3 adds `"thumbnails"`: a grid of named pictures, offered
   *  by `choices`. */
  style?: PropertyFieldStyle | "thumbnails";
  options?: readonly PropertyFieldOption[];
  /** Offer "Bind to data…" (default: when the schema row is bindable). */
  bindable?: boolean;
  /** A STRUCT-typed path: the fields to show, in order (absent = every
   *  declared field; an `open` struct with no `fields` shows none and
   *  falls back to its JSON text). Edits are {@link StructEdit}s. */
  fields?: readonly (string | PropertySubField)[];
  /** A LIST-typed path: how its items present and which edits are
   *  offered. Absent = the defaults of {@link PropertyListPresentation}. */
  items?: PropertyListPresentation;
  /** Leaf chrome passthrough (placeholder, prefix, suffix, icon, …). */
  props?: Record<string, unknown>;
  visible?: SchemaGate;
  enabled?: SchemaGate;
  /** SCHEMA v1.3 — the choices a `thumbnails` row offers: a published
   *  array of {@link SchemaChoice}. The value written is the choice's
   *  `value`, through the row's own write. */
  choices?: { bind: string };
  /** SCHEMA v1.3 — a DURATION stored in one unit and shown in another.
   *  Milliseconds shown as seconds keep every millisecond: 755 reads
   *  "0.755 s", and "0.755" writes 755. */
  time?: PropertyTimeUnits;
  /** SCHEMA v1.3 — a NULLABLE value whose null means "never" (an advance
   *  delay, an expiry): a switch beside the field turns it on and off.
   *  Off writes null and the field reads `label` — distinct from 0. */
  never?: PropertyNever;
  /** SCHEMA v1.3 — show the value read-only, even where the schema row
   *  is writable (a derived summary, a matching index kept in Details). */
  readOnly?: boolean;
  /** SCHEMA v1.3 — more words a panel search finds this row by (its
   *  technical name, the format's own term). */
  terms?: readonly string[];
  /** Never set on a property row (keeps `row.widget` readable on the
   *  union). */
  widget?: undefined;
  value?: undefined;
  list?: undefined;
}

/** SCHEMA v1.3 — one choice of a `thumbnails` row. */
export interface SchemaChoice {
  /** The value the choice writes. */
  value: string;
  /** Its name, under the picture. */
  label: string;
  /** What it holds, read with the name ("Title · Picture"). */
  detail?: string;
  /** A picture: a `data:` or `blob:` URL. Absent = the name alone. */
  image?: string;
}

/** SCHEMA v1.3 — the units of a duration row. */
export interface PropertyTimeUnits {
  stored: "ms" | "s";
  shown: "ms" | "s";
}

/** SCHEMA v1.3 — a nullable value read as "never" when null. */
export interface PropertyNever {
  /** What the field reads while null ("Never"). */
  label: string;
  /** The switch's label ("Advance automatically"). */
  toggle: string;
  /** Written when the switch turns on (default 0, in stored units). */
  onValue?: number;
}

/** SCHEMA v1.3 — a COMMAND row (widget id `paged.command`): a button that
 *  runs a registered command, with an optional number the command takes.
 *  The command does the write; the row is never a second write path. */
export interface SchemaCommandSpec {
  /** The registered command id. */
  command: string;
  /** The button's label. */
  label: string;
  /** The payload as written. */
  payload?: unknown;
  /** The payload read from a published binding when the button runs
   *  (the picked definition, the selected field). Wins over `payload`. */
  payloadBind?: string;
  /** Draw it as the panel's primary action. */
  primary?: boolean;
  /** A whole number the command takes, typed beside the button. Out of
   *  `min`…`max`, the row says so with `rangeMessage` and the button stays
   *  off: nothing runs. */
  input?: {
    label: string;
    min?: SchemaNumber;
    max?: SchemaNumber;
    /** The range sentence, `{min}` and `{max}` filled in. */
    rangeMessage?: string;
    /** The payload member the number goes into (the rest of the payload
     *  as above). Absent = the number IS the payload. */
    field?: string;
    /** The number the field starts with. */
    initial?: SchemaNumber;
  };
}

/** The catalog-widget row (schema v1 / v1.1). */
export interface PanelSchemaWidgetRow {
  /** Catalog widget id (a curated primitive-leaf id the host
   *  registered). An unknown id renders a visible "unknown widget"
   *  placeholder, not a throw. */
  widget: string;
  /** Static props forwarded to the leaf (label, options, placeholder,
   *  …). Must match the leaf's declared `PropSchema`; unknown keys are
   *  ignored by the leaf. */
  props?: Record<string, unknown>;
  /** The widget's primary value binding — the §11.5 ceiling
   *  (`literal | selectionProperty`). Absent = a layout-only / display
   *  leaf (label, section). */
  value?: WidgetValueBinding;
  /** ADDITIVE (schema v1.1) — present iff `widget` is the list widget
   *  (`paged.list`). Scalar rows ignore it; a v1 schema never sets it. */
  list?: SchemaListSpec;
  /** SCHEMA v1.3 — the leaf's `text` prop read off a published binding
   *  (a `paged.label` note, a `paged.readout` value: "4 of 12"). A
   *  read-only row: nothing writes through it. */
  text?: SchemaText;
  /** SCHEMA v1.3 — present iff `widget` is the command row
   *  (`paged.command`). */
  command?: SchemaCommandSpec;
  /** SCHEMA v1.3 — more words a panel search finds this row by. */
  terms?: readonly string[];
  /** Show the row only when this gate is truthy. Absent = always. */
  visible?: SchemaGate;
  /** Enable the row's control only when this gate is truthy. Absent =
   *  always enabled (subject to the widget's own no-write-path
   *  disable). */
  enabled?: SchemaGate;
  /** Never set on a widget row. */
  field?: undefined;
}

/** One panel row: a catalog widget, or an object-model property
 *  field. Discriminate with `isPropertyRow` (plugin-sdk) or `row.field`. */
export type PanelSchemaRow = PanelSchemaWidgetRow | PanelSchemaPropertyRow;

// ---------------------------------------------------------------- sections
//
// A titled group of rows. The section title rides the catalog's
// existing `paged.layout.section` leaf; the section's own `visible`
// gate hides the whole group (and its title) on a published binding.

export interface PanelSchemaSection {
  /** Section title (the kicker / disclosure header). Absent = an
   *  untitled flat group. */
  title?: string;
  /** Render as a collapsible disclosure (the catalog section's
   *  `collapsible` chrome). */
  collapsible?: boolean;
  rows: PanelSchemaRow[];
  /** Hide the entire section (title + rows) on this gate. */
  visible?: SchemaGate;
  /** SCHEMA v1.3 — a stable key, kept while sections move (changed-first
   *  ordering); absent = the title. */
  id?: string;
  /** SCHEMA v1.3 — a line beside the title (the layer it edits). */
  detail?: SchemaText;
  /** SCHEMA v1.3 — a collapsible section starts open (default: open). */
  defaultOpen?: boolean;
  /** SCHEMA v1.3 — the section holds values that differ from their
   *  defaults (published by the plugin, which knows its defaults). */
  changed?: SchemaGate;
  /** SCHEMA v1.3 — the section the user is working in (the active
   *  adjustment): drawn first under `arrange.changedFirst`. */
  active?: SchemaGate;
}

// ------------------------------------------------- schema v1.3: arrangement

/** SCHEMA v1.3 — the panel's sticky IDENTITY header: what every control
 *  below edits, kept above them while they scroll. */
export interface PanelSchemaHeader {
  /** The target's name ("Costs", "Red balance", "Slide 4"). */
  title: SchemaText;
  /** Its detail line ("D2–D25 · 24 cells"). */
  detail?: SchemaText;
  /** How far every edit below reaches ("Entire presentation"). */
  scope?: SchemaText;
  /** Hide the header on this gate (no target). */
  visible?: SchemaGate;
}

/** SCHEMA v1.3 — how a panel arranges its sections. */
export interface PanelSchemaArrange {
  /** Sections whose `active` gate holds draw first, then those whose
   *  `changed` gate holds, then the rest, each group in declared order.
   *  Sections that declare neither gate keep their place at the top. */
  changedFirst?: boolean;
  /** A two-way view switch. `changed` shows the sections whose `active`
   *  or `changed` gate holds (and those that declare neither); `all`
   *  shows every section. Starts on `changed`. */
  views?: { changed: string; all: string };
  /** A search over every row's label, path and `terms` and every section
   *  title and detail: a section with no match hides, a collapsed one
   *  with a match opens while the search lasts. */
  search?: { placeholder: string };
}

// ---------------------------------------------------------------- the schema
//
// The whole panel: identity + chrome + sections. Registered through
// `contribute.panel` exactly like a React `PanelContribution`, but
// with a `schema` instead of a `component` (the host renders it from
// the catalog). The two are mutually exclusive — a contribution is
// EITHER expert-leaf React OR a schema, never both.

export interface PanelSchema {
  /** Stable id, `<namespace>.<panel>` — namespace-checked at register
   *  exactly like a React panel. */
  id: string;
  title: string;
  icon?: string;
  defaultDock?: "left" | "right" | "top" | "bottom" | "center";
  defaultGroup?: string;
  sections: PanelSchemaSection[];
  /** SCHEMA v1.3 — the sticky identity header. */
  header?: PanelSchemaHeader;
  /** SCHEMA v1.3 — changed-first order, views and search. */
  arrange?: PanelSchemaArrange;
}

/** A panel contribution that is a declarative SCHEMA rather than an
 *  expert-leaf React component. The host renders it from the catalog
 *  and subscribes to the bundle's published bindings. Carries no
 *  React — the isolate-ready panel form. */
export interface SchemaPanelContribution {
  id: string;
  title: string;
  icon?: string;
  defaultDock?: "left" | "right" | "top" | "bottom" | "center";
  defaultGroup?: string;
  /** The declarative body (sections/rows/widgets from the catalog). */
  schema: PanelSchema;
  closable?: boolean;
  movable?: boolean;
}

// ------------------------------------------------------------- host renderer
//
// The HOST APP injects a React renderer that turns a `PanelSchema` +
// the bundle's `BindingsSurface` into the actual panel UI (the editor's
// `SchemaPanelRenderer`, which walks the schema through the catalog's
// composition machinery and subscribes to the bindings). Same shape as
// `WidgetSurface` / `ShellSurface`: a value the host injects at
// `loadBundle` time so the SDK adapter stays a pure function over the
// editor handle. Knowingly non-clonable (a React component, like panel
// components — DESIGN.md §6); across the isolate it becomes a host-side
// renderer addressed by the cloned schema + a bindings RPC channel,
// which is a SECOND implementation, not a contract change.
//
// When the host injects NO renderer, `contribute.schemaPanel` registers
// a visible placeholder panel (an honest seam — "schema panel needs a
// host renderer"), never a throw and never fake UI.

export interface SchemaPanelRendererProps {
  schema: PanelSchema;
  /** The bundle's published-bindings surface — the renderer subscribes
   *  to it so `visible`/`enabled` gates react to plugin state. */
  bindings: BindingsSurface;
}

/** The host-injected schema-panel renderer (React). Resolves a schema
 *  through the host's catalog + the bundle's bindings. */
export type SchemaPanelRenderer = ComponentType<SchemaPanelRendererProps>;
