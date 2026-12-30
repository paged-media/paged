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

// The OBJECT MODEL contract (ADR 323; DESIGN.md §21): one addressable
// object graph spanning core and every plugin. Every object has an ADDRESS
// (ADR 131), every property a typed PROPERTY SCHEMA (ADR 132), and one
// `get` / `set` / `query` / `batch` works the same from data bindings, Boa
// scripts, the Node CLI, editor automation and every schema-driven field.
//
//   · `host.contribute.objectModel({ kinds, commands })` — a plugin
//     contributes its object kinds (schema rows + handlers) and typed
//     commands. Handlers run headless: no DOM, no edit context.
//   · `host.objects` — the merged registry (core + every plugin).
//
// Type-only like the rest of this package. The address parser/formatter,
// the selector parser and the value validator are VALUES and live in
// `@paged-media/plugin-sdk` (`parseAddress`, `formatAddress`,
// `parseSelector`, `validateValue`, `coerceValue`).

import type { MutationInput } from "./mutations.js";
import type { Disposable, MutationOutcome } from "./host.js";

// ------------------------------------------------------------ addresses

/**
 * One object's address (ADR 131). A SESSION HANDLE, not a durable
 * reference: InDesign renumbers every `Self` on save, so anything stored in
 * a document (a binding target) is a selector over a stable key — a `Name`
 * or an `x-paged:` label — never a raw id.
 *
 * Canonical core forms (what the formatter emits):
 *   `doc` · `textFrame:<id>` (and `rectangle:` `oval:` `polygon:`
 *   `graphicLine:` `group:`) · `page:<id>` · `page:#<n>` · `spread:<id>` ·
 *   `layer:<id>` · `master:<id>` · `story:<id>` ·
 *   `storyRange:<id>@<start>..<end>` (a caret's paragraph:
 *   `…@<n>..<n>#<paragraph>`; a table cell's own text:
 *   `storyRange:<id>@<table>/<row>,<col>@<start>..<end>`) ·
 *   `field:<story>@<offset>` ·
 *   `table:<id>` · `cell:<table>/<row>,<col>` · `style:<family>/<rest>` ·
 *   `swatch:<rest>` · `gradient:<rest>` · `colorGroup:<rest>` ·
 *   `numberingList:<rest>` · `guide:<id>` · `condition:<rest>` ·
 *   `conditionSet:<rest>` · `section:<id>` · `hyperlink:<id>` ·
 *   `textVariable:<id>` (protocol 71) ·
 *   `master:<id> > <item address>`
 * Aliases that parse and are never emitted: `frame:<id>`,
 * `story:<id>@a..b`, `textframe`, `rect`, `graphicline`, `storyrange`.
 * Plugin objects: `plugin:<pluginId>/<kind>/<rest>`. Batch handles:
 * `$h:<name>`.
 */
export type Address = string;

/** ADR 131 selector: `step *( (" > " | " ") step )`, a step being an
 *  address, a kind or `*` followed by predicates — `[key op value]` with
 *  `= != ^= *=`, keys `name` `label` `label.<key>` `kind` `layer` `style`
 *  or any property path, and `:nth(n)`. */
export type Selector = string;

/** A property path: `frameStrokeWeight`, `name`, `points[3].anchor`,
 *  `labels[x-paged:oid]`. The reserved path `"content"` reads/writes an
 *  object's content (its `ContentSchema`). */
export type PropertyPathName = string;

/** The page-item kinds (core's `ElementId` string-id kinds; `instance`,
 *  a symbol instance, since protocol 78 — engine ADR 1039). */
export type PageItemKind =
  | "textFrame"
  | "rectangle"
  | "oval"
  | "polygon"
  | "graphicLine"
  | "group"
  | "instance";

/** Style families a `style:` address names (= core's `StyleCollection`). */
export type StyleFamily =
  "paragraph" | "character" | "object" | "cell" | "table";

/** A parsed address — what the SDK's `parseAddress` returns and
 *  `formatAddress` takes. Plain data. */
export type ParsedAddress =
  | { kind: "doc" }
  | { kind: "item"; itemKind: PageItemKind; id: string }
  /** `frame:<id>` — kind-agnostic; the resolver finds the item kind. */
  | { kind: "frame"; id: string }
  | { kind: "page"; id: string }
  /** `page:#<n>` — the n-th page, 1-based, document order. */
  | { kind: "pageIndex"; index: number }
  | { kind: "spread"; id: string }
  | { kind: "layer"; id: string }
  | { kind: "master"; id: string }
  | { kind: "story"; id: string }
  /** Story CHARACTERS `[start, end)`, paragraph breaks counting none
   *  (engine ADR 1390). `paragraph` names the paragraph a caret stands in
   *  (at a paragraph's end the offset is also the next one's start);
   *  `cell` addresses a table cell's own text, its offsets the cell's
   *  (engine ADR 1098; extensions ADR 1115). */
  | {
      kind: "storyRange";
      story: string;
      start: number;
      end: number;
      cell?: { table: string; row: number; col: number };
      paragraph?: number;
    }
  | { kind: "field"; story: string; offset: number }
  | { kind: "table"; id: string }
  | { kind: "cell"; table: string; row: number; col: number }
  | { kind: "style"; family: StyleFamily; name: string }
  | {
      kind:
        | "swatch"
        | "gradient"
        | "colorGroup"
        | "numberingList"
        | "condition"
        | "conditionSet";
      name: string;
    }
  | { kind: "guide" | "section" | "hyperlink" | "textVariable"; id: string }
  | { kind: "onMaster"; master: string; item: ParsedAddress }
  | { kind: "plugin"; plugin: string; objectKind: string; id: string }
  | { kind: "handle"; name: string };

/** The ADR 131 address kind of a parsed address (`ParsedAddress` folds the
 *  six item kinds into `item` and the page index into `pageIndex`). */
export type AddressKind = ParsedAddress["kind"];

// ------------------------------------------------------------- schemas

/** ADR 132's value types, mirrored verbatim. Value shapes:
 *   bool → boolean · number → number (in `unit`), or one of its
 *   `keywords` (a span count's `"All"`) · length → number (pt;
 *   unit strings like "3mm" coerce) · color → a swatch ref (`Color/Red`)
 *   · enum → one of `members` · text → string · ref → an address or the
 *   target's self id · bounds → [top,left,bottom,right] · transform →
 *   [a,b,c,d,tx,ty] · point → [x,y] · bytes → Uint8Array · asset → a
 *   `data:<mime>;base64,<payload>` URI or bare base64 (core reads it back
 *   as a `data:` URI typed by the bytes' magic; `host.objects` also takes
 *   a `Uint8Array` / `ArrayBuffer` and encodes it) · list → array · map →
 *   record keyed by string · struct → record. */
export type ValueType =
  | { kind: "bool" }
  | {
      kind: "number";
      integer?: boolean;
      unit?: "pt" | "deg" | "percent" | "em1000" | "ppi";
      /** Words the row also takes in place of a number (core's catalog
       *  `members` on a number row: a span count's `"All"`). */
      keywords?: readonly string[];
    }
  | { kind: "length" }
  | { kind: "color" }
  | { kind: "enum"; members: readonly string[] }
  | { kind: "text"; multiline?: boolean; maxLength?: number }
  | { kind: "ref"; to: string }
  | { kind: "bounds" }
  | { kind: "transform" }
  | { kind: "point" }
  | { kind: "bytes"; mime?: readonly string[] }
  /** `shape` names the encoding core expects (`data:<mime>;base64,<payload>`). */
  | { kind: "asset"; shape?: string }
  | { kind: "list"; of: ValueType; maxItems?: number }
  | { kind: "map"; of: ValueType; keyPattern?: string }
  /** `shape` names a core wire struct (`SwatchColorSpec`, `TabStopSpec`);
   *  `open: true` accepts fields `fields` does not list — core's catalog
   *  (protocol 71) names the shape but not its fields, and the engine
   *  validates them. */
  | {
      kind: "struct";
      fields: Readonly<Record<string, StructField>>;
      shape?: string;
      open?: true;
    };

export type ValueTypeKind = ValueType["kind"];

/**
 * One field of a `struct`: a value type, plus whether a record may omit it.
 *   · `optional: true` — the field may be absent; nothing is filled in.
 *   · `default` — the field may be absent; `host.objects.invoke` (and a
 *     struct-typed `set`) fill the default in before the handler or the
 *     plugin sees the value. The default must satisfy the field's type
 *     (checked at registration).
 * A field with neither is required.
 */
export type StructField = ValueType & { optional?: true; default?: unknown };

/** ADR 132's schema ROW: the one shape every surface answers — what the
 *  core catalog publishes as `objectSchemas` (extensions ADR 332),
 *  `host.objects.schema` serves and `paged.schema` returns, and what
 *  plugins publish. One row per (address kind, path). */
export interface PropertySchema {
  /** ADR 131 kind (`frame`, `swatch`, `storyRange`, `group`, `style`, …);
   *  plugin rows: `plugin:<id>/<kind>` (the registry fills it in when a
   *  kind omits it). An object kind's rows may span several address kinds:
   *  `story` lists `storyRange` rows, `frame` a `group` row. */
  addressKind?: string;
  /** Item kinds the row applies to; omitted = all. */
  appliesTo?: readonly string[];
  path: PropertyPathName;
  type: ValueType;
  /** `null` clears / inherits. */
  nullable?: boolean;
  range?: { min?: number; max?: number; step?: number };
  default?: unknown;
  /** Default `readWrite`. `derived` is computed from other paths. */
  access?: "readWrite" | "readOnly" | "derived";
  /** Core only: the dedicated op a virtual path resolves to; `clearOp`
   *  names the op a `null` write resolves to when clearing is a DIFFERENT
   *  op (`nextTextFrame` → `unlinkFrames`, `opacityMask` →
   *  `releaseOpacityMask`). */
  virtual?: { op: string; field?: string; clearOp?: string } | null;
  /** Core rows: the IDML attributes the value is read from, one per
   *  element it applies on (`kind`: an XML attribute, or a child of the
   *  element's `<Properties>`). */
  idml?: readonly IdmlSpelling[] | null;
  /** Core rows: the wire `Value` variant a write carries (`length`,
   *  `colorRef`, `text`, …), for a caller composing a raw `{ type, value }`. */
  wire?: string;
  /** Default: `access === "readWrite"`. */
  bindable?: boolean;
  /** Plugin rows: the plugin version that added the row. Core rows carry
   *  none. */
  since?: number;
  summary?: string;
  title?: string;
  /** An expensive read (pixels, a whole sheet, story text): `getAll`
   *  skips it unless asked (`getAll(address, { content: true })`). The
   *  `content` row is always heavy. */
  heavy?: boolean;
}

/** Editor ADR 309 / plan C16 — one effect kind of the ordered stack
 *  (engine ADR 1008), as core's catalog describes it (`effectKinds`). The
 *  Effects and Appearance panels and the Effect menu list from these rows,
 *  so a kind core adds appears without a change to a host or plugin. */
export interface EffectKindDescriptor {
  /** The wire kind of an `EffectEntrySpec` (`gaussianBlur`). */
  kind: string;
  /** An English name; a host translates it by `kind`. */
  title: string;
  /** The Effect menu group, one of `effectCategories` — or `stroke` for a
   *  stroke style, which is no Effect menu group (engine ADR 1053). */
  category: string;
  /** One of InDesign's nine: its parameters are the per-field paths in
   *  `fieldPaths`, not entry fields. */
  indesign: boolean;
  /** The transparency targets whose stack takes it. */
  targets: readonly ("object" | "fill" | "stroke" | "content")[];
  /** How often one stack may hold it; absent = without limit. */
  maxPerStack?: number;
  /** The entry carries its own `blendMode` and `opacityPct`. */
  blend: boolean;
  /** The entry's own parameters (`EffectEntrySpec` fields), in form order. */
  params: readonly EffectParamDescriptor[];
  /** InDesign kinds: the path that switches it on the object target. */
  enablePath?: string;
  /** InDesign kinds: its per-field paths on the object target. */
  fieldPaths?: readonly string[];
  /** Engine ADR 1042: a live vector effect (it changes the geometry). */
  vector?: boolean;
  /** Engine ADR 1053: a stroke style (`widthProfile`, `brush`) — applied
   *  from a stroke or brushes panel, not the Effect menu. */
  strokeStyle?: boolean;
}

/** One parameter of a stack-only effect kind. */
export interface EffectParamDescriptor {
  /** The `EffectEntrySpec` field (`radiusPt`). */
  field: string;
  /** An English label; a host translates it by `field`. */
  title: string;
  type: ValueType;
  range?: { min?: number; max?: number };
  default?: unknown;
}

/** One IDML spelling of a core property: `attribute` on `element` (an XML
 *  attribute, or a child of its `<Properties>`). */
export interface IdmlSpelling {
  element: string;
  attribute: string;
  kind?: "attr" | "properties-child";
}

/** What an object's CONTENT is; drives content ops and `get … --content`. */
export interface ContentSchema {
  kind: "text" | "rows" | "cells" | "pixels" | "vector" | "html" | "blob";
  mime?: readonly string[];
}

// -------------------------------------------------------------- values

/** Why a call was refused. Expected failures are results, never throws. */
export type ObjectErrorCode =
  | "badAddress"
  | "unknownAddress"
  | "unknownPath"
  | "unknownCommand"
  | "invalidValue"
  | "readOnly"
  /** In the grammar, but no backend routes it yet (core forms whose write
   *  lands with core's `Set`, ADR 132). */
  | "unmapped"
  | "denied"
  | "failed";

/** One read (ADR 323). `refused` is this SDK's addition: an unknown
 *  address, a bad path or an unmapped kind answer a typed reason rather
 *  than an `absent` that would read as "the path does not apply". */
export type ObjectValue =
  | { kind: "value"; value: unknown }
  | { kind: "mixed" }
  | { kind: "absent" }
  | { kind: "refused"; code: ObjectErrorCode; reason: string };

/** One op of a batch (ADR 323). */
export type ObjectOp =
  | { op: "set"; address: Address; path: PropertyPathName; value: unknown }
  | {
      op: "create";
      kind: string;
      within?: Address;
      props?: Record<string, unknown>;
      handle?: string;
    }
  | { op: "delete"; address: Address }
  | { op: "invoke"; command: string; args: unknown };

/**
 * An edit of a LIST value on a property row: what a
 * host's list field does when the user adds, removes, reorders or edits
 * one item. It is not a new batch op: `planValueEdit` / `editValue`
 * (plugin-sdk) read the current value and LOWER the edit to plain `set`
 * ops — the whole new list on the list's own path, or, when the kind only
 * types its items (`path[].field` rows, no `path` row), `set path[i].field`
 * — so it lands as ONE batch = ONE undo step, through the same validation
 * as any write, and every planner keeps receiving `set` / `create` /
 * `delete` only.
 *   · `add` — insert `item` (absent: the item type's default) at `index`
 *     (absent: the end).
 *   · `remove` — drop the item at `index`.
 *   · `move` — move the item at `from` so it ends up at `to`.
 *   · `itemSet` — replace the item at `index`, or with `field` one field of
 *     a struct item.
 * Indices are positions in the VALUE (a stack painted bottom → top is
 * still indexed bottom-first, whatever order the UI lists it in).
 */
export type ListEdit =
  | { edit: "add"; index?: number; item?: unknown }
  | { edit: "remove"; index: number }
  | { edit: "move"; from: number; to: number }
  | { edit: "itemSet"; index: number; field?: string; value: unknown };

/** An edit of one field of a STRUCT value (a gradient stop, an anchor
 *  point): lowered like {@link ListEdit} to a `set` of the whole struct,
 *  or `set path.field` when the kind types the field as its own row. */
export type StructEdit = { edit: "fieldSet"; field: string; value: unknown };

/** One edit of a list or struct value. */
export type ValueEdit = ListEdit | StructEdit;

/** A container part change, in the WRITER's own `paged/<plugin-id>/`
 *  namespace (relative path; `bytes: null` deletes). */
export interface PartChange {
  path: string;
  bytes: Uint8Array | null;
}

/**
 * What a plugin write produces; the host commits it as ONE undo step.
 *   · `mutations` — core-backed state: folded into the batch.
 *   · `state` — plugin-backed state (the label-hash pattern): the parts
 *     are written first (content-addressed, never overwritten), then the
 *     plugin's label is set on `host` INSIDE the batch. Undo reverts the
 *     label; the plugin reloads the state the label points back to.
 *
 *     `host` is a page item, a story (range), a page (`page:<id>`,
 *     `page:#n` — protocol 70 `setPageMetadata`) or the document (`doc` —
 *     `setDocumentMetadata`).
 *
 *     Core holds ONE label per plugin per host, under exactly
 *     `x-paged:<pluginId>`, whose value is the envelope
 *     `{"v": <int >= 1>, "data": {…}}` (≤ 64 KiB). So `labelKey` is either
 *       - `x-paged:<pluginId>` — `labelValue` IS that whole envelope
 *         (JSON text), and replaces the label; or
 *       - `x-paged:<pluginId>.<sub>` — a SUB-KEY: the registry reads the
 *         current envelope, sets `data[<sub>]` to `labelValue` (parsed
 *         when it is JSON text, else kept as the string) and writes the
 *         merged envelope back. Several sub-keys on one host — in one
 *         write or across writes of one batch — merge into one label.
 *     Any other key is refused before anything applies.
 *   · `both` — the two together.
 *   · `rejected` — a typed no.
 *
 * `created` — the address of each object the write's `create` ops make,
 * ONE per `create` op the planner received, in the order received (the
 * registry splices them into `ObjectWriteResult.created` at the ops'
 * batch positions). When the engine mints the id, write the placeholder
 * `$h:<handle>` (the `bindCreated` handle of that insert) or `$created`
 * (the batch's `createdId`) inside the address; the registry replaces it
 * with the minted element's id after the commit. Omitted: each of those
 * creates answers `""`. A list of the wrong length is refused (`failed`)
 * before anything applies.
 *
 * `followUp` — a write the committed one provokes and that must be part of
 * its undo step (extensions ADR 337, amendment: a recipe parameter written,
 * then the artwork rebuilt from it — the rebuild mints ids the record
 * names, so it can only be planned once the write committed). After the
 * commit the registry calls it with the step's `appliedSeq`; it writes
 * through `host.document.mutate(…, { amend })` and answers the step's
 * number from then on (or nothing, when it wrote nothing). A follow-up that
 * throws or is refused leaves the committed write as it is (the registry
 * logs it); the batch's result still reports one undo step. Follow-ups run
 * in planner order, each amending the number the previous one answered.
 * Called only on a host with `supports("document.mutate.amend@1")`.
 */
export type ObjectFollowUp = (step: {
  appliedSeq: number;
}) => Promise<number | void>;

export type ObjectWrite =
  | {
      kind: "mutations";
      mutations: readonly MutationInput[];
      created?: readonly Address[];
      followUp?: ObjectFollowUp;
    }
  | {
      kind: "state";
      parts: readonly PartChange[];
      host: Address;
      labelKey: string;
      labelValue: string;
      created?: readonly Address[];
      followUp?: ObjectFollowUp;
    }
  | {
      kind: "both";
      mutations: readonly MutationInput[];
      parts: readonly PartChange[];
      host: Address;
      labelKey: string;
      labelValue: string;
      created?: readonly Address[];
      followUp?: ObjectFollowUp;
    }
  /** Refused, for the reader: `reason` is what `batch` answers, under `code`
   *  (`failed` where none is given). */
  | { kind: "rejected"; reason: string; code?: ObjectErrorCode };

/** What a kind's `list` receives. The registry ALSO post-filters the
 *  selector's predicates by reading paths through `get`, so honouring
 *  `predicates` in `list` is an optimisation, never a duty. */
export interface ObjectQuery {
  /** The selector step that selected this kind (`plugin:x/layer[name="a"]`). */
  selector?: Selector;
  kind?: string;
  /** The container the selector scoped the step to (`scope > kind`):
   *  a page item or story (a host), or one of this plugin's own
   *  addresses (`plugin:x/image/1 > plugin:x/layer`). Container scopes
   *  (`doc`, `page:`, `spread:`, `master:`, `layer:`) never reach `list`:
   *  the registry lists unscoped and keeps the objects whose `hostOf` lies
   *  in the container. */
  within?: Address;
  limit?: number;
  /** The step's parsed predicates (this SDK's addition to ADR 323). */
  predicates?: readonly ObjectPredicate[];
}

export interface ObjectPredicate {
  key: string;
  op: "=" | "!=" | "^=" | "*=";
  value: string;
}

// ------------------------------------------------- plugin contribution

/** One object KIND a plugin contributes (ADR 323). Headless; live for the
 *  whole session; declared under `contributes.objectModel.kinds[]`. */
export interface ObjectKindContribution {
  /** Plugin-local kind name (`layer`, `cell`). Addresses are
   *  `plugin:<manifest.id>/<kind>/<id>`. */
  kind: string;
  title: string;
  /** At least one row; validated at registration. */
  schema: readonly PropertySchema[];
  content?: ContentSchema;
  /** The core element hosting an object (frame / scene layer / page /
   *  `doc`): where its labels live (ADR 559), and how the registry scopes
   *  `page:x > plugin:…` selectors. May answer asynchronously. */
  hostOf(address: Address): Address | null | Promise<Address | null>;
  list(query: ObjectQuery): readonly Address[] | Promise<readonly Address[]>;
  get(
    address: Address,
    path: PropertyPathName,
  ): ObjectValue | Promise<ObjectValue>;
  set?(
    address: Address,
    path: PropertyPathName,
    value: unknown,
  ): ObjectWrite | Promise<ObjectWrite>;
  /** Preferred over repeated `set`: many ops, one write, one undo step.
   *  Receives this kind's `set` / `create` / `delete` ops. Ignored when
   *  the contribution has a plugin-level `batch`. */
  batch?(ops: readonly ObjectOp[]): ObjectWrite | Promise<ObjectWrite>;
}

/**
 * A TYPED command (ADR 323): its args and result carry value types, so the
 * CLI, Boa and a generated form can call it without knowing the plugin.
 * `host.objects.invoke` validates `args` first. The untyped
 * `contribute.command` stays for the migration (a shrink-only list).
 */
export interface TypedCommandContribution<A = unknown, R = unknown> {
  id: string;
  title: string;
  /** Usually `{ kind: "struct", fields }`. */
  args: ValueType;
  result?: ValueType;
  handler(ctx: { objects: ObjectsSurface }, args: A): R | Promise<R>;
}

/**
 * The control a template form shows for a module field (G1, engine ADR
 * 1000), and so the value it reads and writes: `text` and `choice` a
 * string, `number` a number, `toggle` a boolean, `picture`
 * `{ name, bytes: Uint8Array }` (read: `{ name }` or null), `table` rows of
 * strings in `columns` order.
 */
export type TemplateFieldControl =
  | { kind: "text"; multiline?: boolean }
  | { kind: "number"; min?: number; max?: number; step?: number }
  | {
      kind: "choice";
      options: readonly { value: string; label?: string }[];
    }
  | { kind: "toggle" }
  | { kind: "picture" }
  | {
      kind: "table";
      columns: readonly { name: string; title?: string }[];
    };

/** A module field as the template names it: the item it is on, the
 *  module's field kind, and the module's own definition (a cell
 *  reference, a block anchor, a layer name). */
export interface TemplateFieldRef {
  /** The field's name in the template. */
  name: string;
  /** The `Self` id of the item the field is on. */
  targetId: string;
  /** The module's field kind, `<manifest.id>.<name>`. */
  kind: string;
  /** The module's definition, as the author wrote it. */
  def: unknown;
}

/** What writing a field's value came to. A refused value names why, in a
 *  sentence a form can show next to the field. */
export type TemplateFieldWrite = { ok: true } | { ok: false; problem: string };

/**
 * A module's TEMPLATE FIELD KIND (G1): a part of its content a template
 * can open to a filler. The engine lists the field and grants its
 * permissions; the module reads and writes the value through its usual
 * door, so the engine's policy still checks every write.
 */
export interface TemplateFieldKindContribution<V = unknown> {
  /** `<manifest.id>.<name>` (`media.paged.sheet.cell`). */
  kind: string;
  title: string;
  /** The control a form shows when `describe` is absent. */
  control: TemplateFieldControl;
  /** The permissions filling a field of this kind takes beyond selecting
   *  the item and writing the module's label on it (`text.edit`): what an
   *  author's tool writes into the field's `grants`. */
  grants?: readonly string[];
  /** The control for one field, when it depends on the definition (a
   *  choice whose options the content lists). */
  describe?(
    ctx: { objects: ObjectsSurface },
    field: TemplateFieldRef,
  ): TemplateFieldControl | Promise<TemplateFieldControl>;
  read(
    ctx: { objects: ObjectsSurface },
    field: TemplateFieldRef,
  ): V | null | Promise<V | null>;
  write(
    ctx: { objects: ObjectsSurface },
    field: TemplateFieldRef,
    value: V,
  ): TemplateFieldWrite | Promise<TemplateFieldWrite>;
}

/** A registered template field kind, as `host.objects` lists it. */
export interface TemplateFieldKindInfo {
  kind: string;
  title: string;
  owner: string;
  control: TemplateFieldControl;
  grants: readonly string[];
}

export interface ObjectModelContribution {
  kinds: readonly ObjectKindContribution[];
  commands?: readonly TypedCommandContribution[];
  /** Template field kinds (G1): the parts of this module's content a
   *  template can open to a filler. Each must be declared in
   *  `contributes.objectModel.templateFields[]`. */
  templateFields?: readonly TemplateFieldKindContribution[];
  /**
   * PLUGIN-level planner: receives every `set` / `create` / `delete` op of
   * a batch that targets ANY of this plugin's kinds, in batch order, and
   * answers ONE write. Use it whenever two kinds share state (an image's
   * layers and adjustments live in one stack): planned per kind, each
   * kind would start from the same state and the second write would drop
   * the first one's changes. When present, the kinds' own `batch`/`set`
   * are not used for writes. Without it, ops are planned per kind, and
   * two per-kind `state` writes landing on the same host are refused
   * (`failed`, "conflicting state writes") rather than silently merged.
   */
  batch?(ops: readonly ObjectOp[]): ObjectWrite | Promise<ObjectWrite>;
}

/** What `contribute.objectModel` returns: a `Disposable` (ADR 323) that
 *  can also announce changes the engine does not see (wasm-held state). */
export interface ObjectModelHandle extends Disposable {
  /** No argument = every object of this plugin may have changed. */
  changed(addresses?: readonly Address[]): void;
}

// -------------------------------------------------------- host.objects

export interface ObjectWriteResult {
  applied: boolean;
  reason?: string;
  /** Engine undo steps the write took: a batch is ONE. */
  undoSteps: 0 | 1;
  /** This SDK's additions: the refusal code and the failing op. */
  code?: ObjectErrorCode;
  index?: number;
  /** The engine outcome (minted ids for `create`/`$h:`). */
  outcome?: MutationOutcome;
  /** The address of every object a `create` op made, in op order (this
   *  SDK's addition; a core create needs engine protocol 71). */
  created?: readonly Address[];
  /** One entry per typed CORE command (`invoke` of `core.<op>`) the batch
   *  ran, in op order: its op index and the addresses of what it created
   *  (this SDK's addition). */
  commands?: readonly ObjectCommandResult[];
}

/** What one typed core command of a batch made. */
export interface ObjectCommandResult {
  index: number;
  command: string;
  created: readonly Address[];
}

export interface ObjectChange {
  /** Empty = "anything may have changed" (core reports page-level damage
   *  today, not addresses). */
  addresses: readonly Address[];
  paths?: readonly string[];
  origin: "core" | string;
}

export interface ObjectKindInfo {
  owner: "core" | string;
  /** Qualified: core kinds bare (`frame`), plugin kinds
   *  `plugin:<pluginId>/<kind>`. */
  kind: string;
  title: string;
  /** The address form, e.g. `plugin:acme.notes/note/<id>`. */
  addressForm: string;
}

export interface ObjectCommandInfo {
  id: string;
  title: string;
  owner: string;
  args: ValueType;
  result?: ValueType;
}

/** `host.objects` — the one registry over core and every plugin. */
/** How an object write lands in the history. */
export interface ObjectWriteOptions {
  /** Names the undo step (engine ADR 1030). */
  label?: string;
  /** Consecutive writes with one key are ONE undo step (engine ADR 1304);
   *  the run ends at a write with another key or none, an undo or a redo,
   *  a gesture, or the host's end of the run. */
  coalesce?: string;
}

export interface ObjectsSurface {
  /** The addresses a selector names; rejects (`invalidSelector`) when the
   *  selector does not parse, so a typo never reads as "nothing matched". */
  query(selector: Selector, opts?: { limit?: number }): Promise<Address[]>;
  get(address: Address, path: PropertyPathName): Promise<ObjectValue>;
  /** Every schema path of the object, read — except `heavy` rows (and
   *  `content`), which are read only with `{ content: true }`. */
  getAll(
    address: Address,
    opts?: { content?: boolean },
  ): Promise<Record<string, ObjectValue>>;
  /** `opts.label` names the undo step (engine ADR 1030; probe
   *  `supports("document.undoLog@1")`, an older host ignores it).
   *  `opts.coalesce` joins consecutive writes with one key into ONE undo
   *  step (engine ADR 1304, protocol 80): a numeric field's scrub sends
   *  its previews and its release with one key. */
  set(
    address: Address,
    path: PropertyPathName,
    value: unknown,
    opts?: ObjectWriteOptions,
  ): Promise<ObjectWriteResult>;
  /** All-or-nothing: validated and planned before anything applies; core
   *  ops and plugin plans land as ONE engine batch = one undo step, named
   *  `opts.label` when given (engine ADR 1030); writes with one
   *  `opts.coalesce` key join one step (engine ADR 1304). */
  batch(
    ops: readonly ObjectOp[],
    opts?: ObjectWriteOptions,
  ): Promise<ObjectWriteResult>;
  /** The rows of an address's kind, or of a qualified kind name. Empty
   *  when the kind is unknown. */
  schema(addressOrKind: Address | string): Promise<readonly PropertySchema[]>;
  kinds(): Promise<readonly ObjectKindInfo[]>;
  /** Typed commands contributed through `contribute.objectModel`. */
  commands(): Promise<readonly ObjectCommandInfo[]>;
  /** Run a typed command. Rejects with an `Error` whose message starts
   *  with the refusal code (`unknownCommand: …`, `invalidValue: …`).
   *  A CORE command (`core.<op>`, listed by `commands()` with owner
   *  `"core"`) runs as ONE batch and answers `{ created, undoSteps }`;
   *  it also joins `batch` as an `invoke` op (one undo step with the
   *  batch's sets / creates / deletes). */
  invoke(command: string, args: unknown): Promise<unknown>;
  /** The template field kinds the loaded modules contribute (G1). */
  templateFieldKinds(): Promise<readonly TemplateFieldKindInfo[]>;
  /** A module field's control and value; rejects (`unknownFieldKind`)
   *  when no loaded module has the field's kind. */
  readTemplateField(
    field: TemplateFieldRef,
  ): Promise<{ control: TemplateFieldControl; value: unknown }>;
  /** Writes a module field's value through its module; a refused value
   *  answers `{ ok: false, problem }`, an unknown kind rejects
   *  (`unknownFieldKind`). */
  writeTemplateField(
    field: TemplateFieldRef,
    value: unknown,
  ): Promise<TemplateFieldWrite>;
  onDidChange(
    listener: (e: ObjectChange) => void,
    filter?: { selector?: Selector },
  ): Disposable;
}
