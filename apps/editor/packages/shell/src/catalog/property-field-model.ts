/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// ADR 323 — the pure half of the schema-driven `PropertyField`.
//
// Everything a field decides WITHOUT React lives here, so the node unit
// test (`scripts/object-model.test.mjs`) pins it: which widget a
// `ValueType` gets, how typed text becomes a value (and when it is
// refused — never coerced silently, ADR 323 rule 3), how a multi-object
// selection collapses to ONE state, and how "Bind to data…" names its
// target durably (ADR 558/559: a selector over a Name or an `x-paged:oid`
// label, never a session address).
//
// Types-only imports: node's type stripping runs this file as-is.

import {
  decodeEnvelope,
  encodeEnvelope,
  parseLength,
} from "@paged-media/helpers";

import type {
  ShellObjectOp,
  ShellObjectValue,
  ShellPropertySchema,
  ShellValueEdit,
  ShellValueType,
} from "./object-model-types";
import { enumMemberLabel, type FieldValueState } from "@paged-media/panel-kit";
import { t as tr } from "@paged-media/strings";

import { LIST, PARSE } from "./messages";

// ------------------------------------------------------------ widgets

export type FieldWidget =
  | "toggle"
  | "checkbox"
  | "slider"
  | "number"
  | "length"
  | "color"
  | "select"
  | "segments"
  | "collection"
  | "text"
  | "bounds"
  | "transform"
  | "point"
  | "ref"
  | "list"
  | "items"
  | "struct"
  | "json";

export interface FieldOption {
  value: string;
  label?: string;
  /** What choosing it does, in words (a select's option description,
   *  Direct Layout 11.05). */
  description?: string;
}

/** Panel-side presentation over a schema row. It never changes the TYPE:
 *  enum-like core paths are still `text` until core publishes their
 *  members (ADR 132), so a panel may offer its known IDML strings as
 *  options — the field writes them as text, validated as text. */
export interface FieldPresentation {
  options?: readonly FieldOption[];
  /** `select` (default with options), icon/label `segments`, or
   *  `collection` — a select over a document collection (swatches,
   *  gradients) named by `collection`; the row's type still decides
   *  what is written (`color` → a swatch ref). */
  style?: "select" | "segments" | "collection" | "checkbox" | "slider";
  collection?: string;
  /** A STRUCT row: the fields to show, in order (plugin-api
   *  `PanelSchemaPropertyRow.fields`). Absent = every declared field. */
  fields?: readonly (string | SubFieldPresentation)[];
  /** A LIST row: item presentation and the offered edits (plugin-api
   *  `PropertyListPresentation`). */
  items?: ListPresentation;
}

/** One sub-field of a struct value (plugin-api `PropertySubField`). */
export interface SubFieldPresentation {
  field: string;
  label?: string;
  style?: "select" | "segments" | "collection";
  options?: readonly FieldOption[];
  props?: Record<string, unknown>;
}

/** How a list row presents its items (plugin-api `PropertyListPresentation`). */
export interface ListPresentation {
  fields?: readonly (string | SubFieldPresentation)[];
  itemLabel?: string;
  add?: boolean;
  remove?: boolean;
  reorder?: boolean;
  reversed?: boolean;
  newItem?: unknown;
}

export function widgetFor(
  type: ShellValueType,
  presentation?: FieldPresentation,
): FieldWidget {
  if (presentation?.style === "collection" && presentation.collection) {
    if (type.kind === "color" || type.kind === "ref" || type.kind === "text")
      return "collection";
  }
  // A text / ref row — or a number row (a span count: 2…6, the engine's
  // "All") — the panel offers named values for is a select over them.
  const offered =
    type.kind === "enum" ||
    ((type.kind === "text" || type.kind === "ref" || type.kind === "number") &&
      (presentation?.options?.length ?? 0) > 0);
  if (offered)
    return presentation?.style === "segments" ? "segments" : "select";
  switch (type.kind) {
    case "bool":
      // A checkbox where the panel asks for one (an option among options,
      // Direct Layout 11.07); a switch otherwise (a setting that acts).
      return presentation?.style === "checkbox" ? "checkbox" : "toggle";
    case "number":
      // A slider beside its number where the panel asks for one (a
      // bounded amount: an opacity, Direct Layout 11.20).
      return presentation?.style === "slider" ? "slider" : "number";
    case "length":
      return "length";
    case "color":
      return "color";
    case "text":
    case "asset":
      return "text";
    case "ref":
      return "ref";
    case "bounds":
      return "bounds";
    case "transform":
      return "transform";
    case "point":
      return "point";
    case "list":
      // A list of records (an appearance stack, gradient stops) — or any
      // list the panel gave an item presentation — is an item editor; a
      // list of scalars stays the typed text field ("0, 4, 2").
      // A list of references the panel names a collection for (a colour
      // group's swatches) is an item editor too: each item a picker over
      // that collection, titled by its name (R13, ADR 254).
      return type.of.kind === "struct" ||
        presentation?.items ||
        presentation?.collection
        ? "items"
        : "list";
    case "struct":
      return Object.keys(type.fields).length > 0 ||
        (presentation?.fields?.length ?? 0) > 0
        ? "struct"
        : "json";
    default:
      return "json";
  }
}

/** The options a select offers: an enum's members (labelled by the
 *  presentation when it names them), else the presentation's own. */
export function optionsFor(
  type: ShellValueType,
  presentation?: FieldPresentation,
  nullable?: boolean,
): FieldOption[] {
  const given = presentation?.options ?? [];
  if (type.kind === "number" && !nullable) {
    return given
      .filter((o) => o.value !== CLEAR_OPTION)
      .map((o) => ({ value: o.value, label: o.label ?? o.value }));
  }
  if (type.kind !== "enum")
    return given.map((o) => ({ value: o.value, label: o.label ?? o.value }));
  // A segmented control is a curated set of icon buttons: it keeps the
  // panel's options (those the schema still has), where a select lists
  // every member. Listing all of them here grew Align and Position by
  // members with no glyph (ToBindingSide, …) and Case by CapToSmallCap.
  if (presentation?.style === "segments" && given.length > 0) {
    return given
      .filter((o) => type.members.includes(o.value))
      .map((o) => ({ value: o.value, label: o.label ?? o.value }));
  }
  // A member the panel does not name reads in words (R13, ADR 254),
  // never as the engine's identifier.
  const members = type.members.map((m) => {
    const named = given.find((o) => o.value === m);
    return {
      value: m,
      label: named?.label ?? enumMemberLabel(m),
      ...(named?.description ? { description: named.description } : {}),
    };
  });
  // A NULLABLE enum row can also be cleared (a paragraph back to its
  // style's value): the panel's empty-valued option names that, and the
  // field writes it as null (see CLEAR_OPTION).
  const clear = nullable
    ? given.find((o) => o.value === CLEAR_OPTION)
    : undefined;
  return clear
    ? [
        { value: CLEAR_OPTION, label: clear.label ?? tr(LIST.default) },
        ...members,
      ]
    : members;
}

/** The option value that clears a nullable row (writes `null`). */
export const CLEAR_OPTION = "";

/** What picking `option` in a select writes: the clear option of a
 *  nullable row is null; a number row's numeric option is the number
 *  (anything else is written as picked and the row's validation answers). */
export function optionValue(
  type: ShellValueType,
  option: string,
  nullable: boolean,
): unknown {
  if (
    option === CLEAR_OPTION &&
    nullable &&
    (type.kind === "enum" || type.kind === "number")
  )
    return null;
  if (
    type.kind === "number" &&
    option.trim() !== "" &&
    Number.isFinite(Number(option))
  )
    return Number(option);
  return option;
}

// ------------------------------------------------------ parse / format

/** Lengths parse with the SDK's table (`@paged-media/helpers`; a test
 *  there holds it equal to plugin-sdk's public `parseLength`). */
export { parseLength };

export type ParseResult =
  { ok: true; value: unknown } | { ok: false; reason: string };

const NUMS = /[\s,;]+/;

function numbers(
  text: string,
  n: number | null,
  each: (t: string) => number | null,
): number[] | null {
  const trimmed = text.trim().replace(/^\[|\]$/g, "");
  const parts = trimmed === "" ? [] : trimmed.split(NUMS);
  if (n !== null && parts.length !== n) return null;
  const out: number[] = [];
  for (const p of parts) {
    const v = each(p);
    if (v === null || !Number.isFinite(v)) return null;
    out.push(v);
  }
  return out;
}

const plainNumber = (t: string): number | null => {
  const n = Number(t);
  return t.trim() !== "" && Number.isFinite(n) ? n : null;
};

function inRange(
  n: number,
  row: Pick<ShellPropertySchema, "range"> | undefined,
): string | null {
  const r = row?.range;
  if (r?.min !== undefined && n < r.min)
    return tr(PARSE.below, { value: n, min: r.min });
  if (r?.max !== undefined && n > r.max)
    return tr(PARSE.above, { value: n, max: r.max });
  return null;
}

/** Typed text → a value of `type`, or a refusal with a reason. */
export function parseInput(
  type: ShellValueType,
  text: string,
  row?: Pick<ShellPropertySchema, "range">,
): ParseResult {
  const no = (reason: string): ParseResult => ({ ok: false, reason });
  const t = text.trim();
  switch (type.kind) {
    case "bool":
      if (/^(true|yes|1|on)$/i.test(t)) return { ok: true, value: true };
      if (/^(false|no|0|off)$/i.test(t)) return { ok: true, value: false };
      return no(tr(PARSE.notBool, { text }));
    case "number": {
      if (type.keywords?.includes(t)) return { ok: true, value: t };
      const n = plainNumber(t.replace(/\s*%$/, "").replace(/\s*°$/, ""));
      if (n === null) return no(tr(PARSE.notNumber, { text }));
      if (type.integer && !Number.isInteger(n))
        return no(tr(PARSE.notWholeNumber, { text }));
      const e = inRange(n, row);
      return e ? no(e) : { ok: true, value: n };
    }
    case "length": {
      const n = parseLength(t);
      if (n === null) return no(tr(PARSE.notLength, { text }));
      const e = inRange(n, row);
      return e ? no(e) : { ok: true, value: n };
    }
    case "enum":
      return type.members.includes(t)
        ? { ok: true, value: t }
        : no(tr(PARSE.notOneOf, { text, members: type.members.join(", ") }));
    case "bounds": {
      const v = numbers(t, 4, parseLength);
      return v ? { ok: true, value: v } : no(tr(PARSE.bounds));
    }
    case "transform": {
      const v = numbers(t, 6, plainNumber);
      return v ? { ok: true, value: v } : no(tr(PARSE.transform));
    }
    case "point": {
      const v = numbers(t, 2, parseLength);
      return v ? { ok: true, value: v } : no(tr(PARSE.point));
    }
    case "list": {
      const of = type.of;
      if (of.kind === "length" || of.kind === "number") {
        const v = numbers(
          t,
          null,
          of.kind === "length" ? parseLength : plainNumber,
        );
        if (!v)
          return no(
            tr(of.kind === "length" ? PARSE.notLengths : PARSE.notNumbers, {
              text,
            }),
          );
        if (type.maxItems !== undefined && v.length > type.maxItems) {
          return no(tr(PARSE.atMost, { max: type.maxItems }));
        }
        return { ok: true, value: v };
      }
      return parseJson(text);
    }
    case "map":
    case "struct":
      return parseJson(text);
    case "text":
      if (type.maxLength !== undefined && text.length > type.maxLength) {
        return no(tr(PARSE.longerThan, { max: type.maxLength }));
      }
      return { ok: true, value: text };
    default:
      // color / ref / asset: a reference string, written as typed.
      return t === "" ? no(tr(PARSE.emptyReference)) : { ok: true, value: t };
  }
}

function parseJson(text: string): ParseResult {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, reason: tr(PARSE.notJson, { text }) };
  }
}

const trim = (n: number): string => String(Math.round(n * 1000) / 1000);

/** A value → the text `parseInput` reads back to the same value. */
export function formatValue(type: ShellValueType, value: unknown): string {
  if (value === null || value === undefined) return "";
  switch (type.kind) {
    case "bool":
      return value ? "true" : "false";
    case "number":
    case "length":
      return typeof value === "number" ? trim(value) : String(value);
    case "bounds":
    case "point":
      return Array.isArray(value)
        ? value.map((n) => trim(Number(n))).join(", ")
        : String(value);
    case "transform":
      return Array.isArray(value)
        ? value.map((n) => trim(Number(n))).join(" ")
        : String(value);
    case "list":
      if (
        Array.isArray(value) &&
        (type.of.kind === "length" || type.of.kind === "number")
      ) {
        return value.map((n) => trim(Number(n))).join(", ");
      }
      return JSON.stringify(value);
    case "map":
    case "struct":
      return JSON.stringify(value);
    default:
      return String(value);
  }
}

// ------------------------------------------------ selection reduction

/** What one field shows for its whole target set.
 *
 *  The read side answers the first five: no target, one value, values that
 *  differ (`count` of distinct ones), no such entry, or a refusal. The
 *  value's STANDING (Direct Layout §3, "Field semantics") lifts a `value`
 *  into one of the next four when it is known (`withProvenance`, from the
 *  engine's explain read): inherited from a source, a local override of an
 *  inherited value, bound to data, or locked by an owner; `unavailable`
 *  says why there is no value at all (not the same as mixed, nor as
 *  locked). The standing states carry the value: `fieldValueOf` reads it
 *  from any of them. */
export type FieldState =
  | { state: "none" }
  | { state: "value"; value: unknown }
  | { state: "mixed"; count?: number }
  | { state: "absent" }
  | { state: "refused"; code: string; reason: string }
  | {
      state: "inherited";
      value: unknown;
      source: string;
      /** Shows the source's definition, applying nothing. */
      reveal?: () => void;
    }
  | { state: "local"; value: unknown; inherited: unknown; source?: string }
  | {
      state: "bound";
      value: unknown;
      source: string;
      record?: string;
      reveal?: () => void;
    }
  | { state: "locked"; value: unknown; owner: string }
  | { state: "unavailable"; reason: string };

/** The states that show a value. */
export type ValuedFieldState = Extract<FieldState, { value: unknown }>;

/** The state shows a value (plain, or with its standing). */
export function hasFieldValue(s: FieldState): s is ValuedFieldState {
  return "value" in s;
}

/** The value a state shows; undefined where it shows none. */
export function fieldValueOf(s: FieldState): unknown {
  return hasFieldValue(s) ? s.value : undefined;
}

/** The read side's verdict of a state: a standing state reads as `value`,
 *  `unavailable` as `absent` (the four-state verdict of the composition
 *  renderer's hooks, and of a write's planning). */
export function readStateOf(
  s: FieldState,
): "none" | "value" | "mixed" | "absent" | "refused" {
  if (hasFieldValue(s)) return "value";
  if (s.state === "unavailable") return "absent";
  return s.state;
}

/** A field state as the kit's field-state vocabulary (panel-kit
 *  `FieldValueState`): what a widget shows beside its value. `format`
 *  writes an inherited value as text ("112 pt"). Null for the states the
 *  widget shows by itself (a value, none, absent, refused). */
export function fieldValueStateOf(
  s: FieldState,
  format: (value: unknown) => string = (v) => String(v),
): FieldValueState | null {
  switch (s.state) {
    case "inherited":
      return {
        state: "inherited",
        source: s.source,
        ...(s.reveal ? { reveal: s.reveal } : {}),
      };
    case "local":
      return {
        state: "local",
        inherited: s.inherited == null ? undefined : format(s.inherited),
        ...(s.source !== undefined ? { source: s.source } : {}),
      };
    case "bound":
      return {
        state: "bound",
        source: s.source,
        ...(s.record !== undefined ? { record: s.record } : {}),
        ...(s.reveal ? { reveal: s.reveal } : {}),
      };
    case "locked":
      return { state: "locked", owner: s.owner };
    case "unavailable":
      return { state: "unavailable", reason: s.reason };
    case "mixed":
      return {
        state: "mixed",
        ...(s.count !== undefined ? { count: s.count } : {}),
      };
    default:
      return null;
  }
}

const same = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/** Collapse one read per selected object into one state. Disagreement is
 *  `mixed` (with how many distinct values) — never a picked winner; an
 *  object the path does not apply to beside one it does is also `mixed`; a
 *  refusal anywhere wins (the field must say WHY it cannot work). */
export function reduceValues(values: readonly ShellObjectValue[]): FieldState {
  if (values.length === 0) return { state: "none" };
  const refusal = values.find((v) => v.kind === "refused");
  if (refusal && refusal.kind === "refused") {
    return { state: "refused", code: refusal.code, reason: refusal.reason };
  }
  if (values.every((v) => v.kind === "absent")) return { state: "absent" };
  if (values.some((v) => v.kind !== "value")) return { state: "mixed" };
  const distinct: unknown[] = [];
  for (const v of values as readonly { value: unknown }[])
    if (!distinct.some((d) => same(d, v.value))) distinct.push(v.value);
  return distinct.length === 1
    ? { state: "value", value: distinct[0] }
    : { state: "mixed", count: distinct.length };
}

/** One commit over the selection = ONE batch = one undo step. */
export function setOps(
  addresses: readonly string[],
  path: string,
  value: unknown,
): ShellObjectOp[] {
  return addresses.map((address) => ({ op: "set", address, path, value }));
}

// ------------------------------------------------- Bind to data… target

/** ADR 559 §4 — the stable object id, minted on first reference, because
 *  InDesign renumbers every `Self` on save. */
export const OID_LABEL_KEY = "x-paged:oid";

/** A selector predicate value, quoted (ADR 131: `"…"` with `\` escapes). */
export function quoteSelectorValue(text: string): string {
  return `"${text.replace(/["\\]/g, (c) => `\\${c}`)}"`;
}

interface BindingsProbeObjects {
  query(selector: string): Promise<readonly string[]>;
}

/** What the badge reads of the data door (`data@1`): the defined bindings,
 *  where they are placed (and at which record), and what an expression
 *  gives at a record. */
interface BindingsProbeService {
  bindings?(): Promise<
    readonly {
      id?: string;
      target: string;
      path: string;
      query?: string;
      expr?: string;
    }[]
  >;
  placements?(): Promise<
    readonly { binding: string; address: string; record?: number }[]
  >;
  evaluate?(
    query: string,
    expr: string,
    record: number,
  ): Promise<{ display: string; error?: string }>;
}

/** A bound field's binding (Direct Layout ch32, Bound): its source (the
 *  query), the expression, the record the targets show (0-based; null when
 *  the binding is not placed once per record) and the value the
 *  expression gives there (null when it cannot be evaluated). */
export interface FieldBinding {
  id: string;
  query: string;
  expr: string;
  record: number | null;
  display: string | null;
}

/** The first binding of `path` on one of `addresses`: its target is one of
 *  them, or a selector that selects one. */
async function findBinding(
  service: BindingsProbeService | null,
  objects: BindingsProbeObjects,
  addresses: readonly string[],
  path: string,
) {
  if (addresses.length === 0 || !service?.bindings) return null;
  let bindings: Awaited<
    ReturnType<NonNullable<BindingsProbeService["bindings"]>>
  >;
  try {
    bindings = await service.bindings();
  } catch {
    return null;
  }
  for (const b of bindings) {
    if (b.path !== path || !b.target) continue;
    if (addresses.includes(b.target)) return b;
    try {
      const hits = await objects.query(b.target);
      if (hits.some((h) => addresses.includes(h))) return b;
    } catch {
      /* a selector that does not resolve selects nothing */
    }
  }
  return null;
}

/** The binding of `path` on `addresses` with its record and evaluated
 *  value; null when none binds it (or no service is up). */
export async function probeBinding(
  service: BindingsProbeService | null,
  objects: BindingsProbeObjects,
  addresses: readonly string[],
  path: string,
): Promise<FieldBinding | null> {
  const b = await findBinding(service, objects, addresses, path);
  if (!b) return null;
  const id = b.id ?? "";
  let record: number | null = null;
  try {
    const placed = (await service?.placements?.()) ?? [];
    const here = placed.find(
      (p) => p.binding === id && addresses.includes(p.address),
    );
    record = here?.record ?? null;
  } catch {
    /* where it is placed is not known: no record */
  }
  let display: string | null = null;
  if (b.query && b.expr && service?.evaluate) {
    try {
      const v = await service.evaluate(b.query, b.expr, record ?? 0);
      display = v.error ? null : v.display;
    } catch {
      /* not evaluable now */
    }
  }
  return {
    id,
    query: b.query ?? "",
    expr: b.expr ?? "",
    record,
    display,
  };
}

/** Is `path` bound on any of `addresses`? Asked of the document's data door
 *  (`data@1`, whichever bundle serves it): a binding counts when it binds
 *  `path` and its target is one of the addresses or a selector that selects
 *  one. `false` when no service is up, it lists no bindings, or it fails. */
export async function probeBound(
  service: BindingsProbeService | null,
  objects: BindingsProbeObjects,
  addresses: readonly string[],
  path: string,
): Promise<boolean> {
  return (await findBinding(service, objects, addresses, path)) !== null;
}

/** The engine gates every `x-paged:` label value to `{ v, data }`. */
export function oidEnvelope(oid: string): string {
  return encodeEnvelope({ oid });
}

export function oidFromEnvelope(
  text: string | null | undefined,
): string | null {
  const oid = decodeEnvelope<{ oid?: unknown }>(text)?.data?.oid;
  return typeof oid === "string" ? oid : null;
}

const PAGE_ITEM_KINDS = new Set([
  "textFrame",
  "rectangle",
  "oval",
  "polygon",
  "graphicLine",
  "group",
  "frame",
]);

/** The selector KIND word for an address's object (`rectangle:u1` → `frame`). */
export function selectorKindOf(address: string): string {
  const head = address.slice(0, Math.max(0, address.indexOf(":")));
  return PAGE_ITEM_KINDS.has(head) ? "frame" : head || "*";
}

/** Address kinds named by an IDML Self id that round-trips (bound as
 *  the address itself; see `resolveBindTarget`). */
const SELF_ID_KINDS = new Set([
  "page",
  "spread",
  "master",
  "layer",
  "style",
  "swatch",
  "gradient",
  "colorGroup",
  "numberingList",
  "condition",
  "conditionSet",
  "textVariable",
  "section",
  "guide",
  "hyperlink",
  // A story's Self id round-trips too, and carries no label of its own
  // (page growth, story-level paths); a text field is its story plus the
  // marker's offset — the address core resolves, with no element to
  // label.
  "story",
  "field",
]);

export interface BindTargetDeps {
  objects: { query(selector: string): Promise<string[]> };
  /** The element's IDML `Name`, when core models one. */
  readName(address: string): Promise<string | null>;
  /** The element's existing `x-paged:oid`, if any. */
  readOid(address: string): Promise<string | null>;
  /** Write `x-paged:oid = envelope` on the element (one undo step). */
  writeOid(address: string, envelope: string): Promise<void>;
  mintOid(): string;
}

export interface BindTarget {
  selector: string;
  via: "name" | "oid" | "plugin" | "address";
  /** An oid label was written to make the selector durable. */
  wrote: boolean;
}

/**
 * The durable target of a binding on `address` (ADR 558 `TargetRef`):
 *   1. a plugin address IS its plugin-local stable key (ADR 559 §6);
 *   2. a `Name` — only when the registry resolves it to exactly this
 *      object (so it self-upgrades the day core models `Name`, and an
 *      ambiguous name is never used);
 *   3. otherwise an `x-paged:oid` label: reused, or minted and written
 *      when `write` (a dry run — the not-yet path — writes nothing).
 */
export async function resolveBindTarget(
  deps: BindTargetDeps,
  address: string,
  opts: { write: boolean },
): Promise<BindTarget> {
  if (address.startsWith("plugin:")) {
    return { selector: address, via: "plugin", wrote: false };
  }
  // A document-level object addressed by its IDML Self id (a style, a
  // swatch, a page, a text variable, …) or the document itself: the
  // address IS durable — the Self id round-trips through IDML — and
  // there is no page item to carry an oid label.
  if (address === "doc" || SELF_ID_KINDS.has(selectorKindOf(address))) {
    return { selector: address, via: "address", wrote: false };
  }
  const kind = selectorKindOf(address);
  const name = await deps.readName(address);
  if (name) {
    const selector = `${kind}[name=${quoteSelectorValue(name)}]`;
    let hits: string[] = [];
    try {
      hits = await deps.objects.query(selector);
    } catch {
      hits = [];
    }
    if (hits.length === 1 && hits[0] === address) {
      return { selector, via: "name", wrote: false };
    }
  }
  const existing = await deps.readOid(address);
  const oid = existing ?? deps.mintOid();
  let wrote = false;
  if (!existing && opts.write) {
    await deps.writeOid(address, oidEnvelope(oid));
    wrote = true;
  }
  return {
    selector: `${kind}[label.${OID_LABEL_KEY}*=${quoteSelectorValue(`"oid":"${oid}"`)}]`,
    via: "oid",
    wrote,
  };
}

/** A minimal structural check of command args against their declared
 *  type (the SDK's `validateValue` lives in plugin-sdk, which the shell
 *  does not depend on). `null` = conforms. */
export function checkArgs(
  type: ShellValueType,
  value: unknown,
  at = "args",
): string | null {
  switch (type.kind) {
    case "struct": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return `${at} must be a record`;
      }
      const rec = value as Record<string, unknown>;
      if (!type.open) {
        for (const k of Object.keys(rec)) {
          if (!(k in type.fields)) return `${at} has an extra field "${k}"`;
        }
      }
      for (const [k, t] of Object.entries(type.fields)) {
        if (!(k in rec) || rec[k] === undefined) {
          if (t.optional) continue;
          return `${at}.${k} is missing`;
        }
        if (rec[k] === null && t.optional) continue;
        const e = checkArgs(t, rec[k], `${at}.${k}`);
        if (e) return e;
      }
      return null;
    }
    case "list":
      if (!Array.isArray(value)) return `${at} must be a list`;
      for (const [i, item] of value.entries()) {
        const e = checkArgs(type.of, item, `${at}[${i}]`);
        if (e) return e;
      }
      return null;
    case "bool":
      return typeof value === "boolean" ? null : `${at} must be a boolean`;
    case "number":
      if (typeof value === "string" && type.keywords?.includes(value))
        return null;
      return typeof value === "number" && Number.isFinite(value)
        ? null
        : `${at} must be a number`;
    case "length":
      return typeof value === "number" && Number.isFinite(value)
        ? null
        : `${at} must be a number`;
    case "enum":
      return typeof value === "string" && type.members.includes(value)
        ? null
        : `${at} must be one of ${type.members.join(" | ")}`;
    case "text":
    case "color":
    case "ref":
    case "asset":
      return typeof value === "string" ? null : `${at} must be a string`;
    default:
      return null;
  }
}

// ------------------------------------------- plugin bind targets

/** ADR 323 — how a plugin field's object is reached DURABLY (a plugin
 *  address is a session handle). `selector`: the selector the panel
 *  declared (used when it still selects this object). `host`: the core
 *  object hosting it — its durable core target (a Name or an
 *  `x-paged:oid` label), then `> kind`. `:nth(n)` disambiguates. */
export interface BindScope {
  selector?: string;
  host?: { address: string; element: unknown };
  /** Hosts that MAY hold the object (the selection, for a field whose
   *  address came from a published binding): the first whose
   *  `<host> > kind` selects it is used as `host`. */
  hostCandidates?: readonly { address: string; element: unknown }[];
  kind?: string;
}

export type BindScopeOf = (address: string) => BindScope | null;

/** Pick the selector that still names exactly `address`: the selector
 *  itself, or its `:nth(n)` when it selects several. `null` = it does not
 *  select the object (the caller falls back). */
async function narrowTo(
  objects: { query(selector: string): Promise<string[]> },
  selector: string,
  address: string,
): Promise<string | null> {
  let hits: string[] = [];
  try {
    hits = await objects.query(selector);
  } catch {
    return null;
  }
  const i = hits.indexOf(address);
  if (i < 0) return null;
  return hits.length === 1 ? selector : `${selector}:nth(${i + 1})`;
}

/** The durable selector of a plugin object reached through a declared
 *  selector or its core host (see `BindScope`). */
export async function scopedBindTarget(
  objects: { query(selector: string): Promise<string[]> },
  address: string,
  scope: BindScope,
  hostTarget: (host: {
    address: string;
    element: unknown;
  }) => Promise<{ selector: string; wrote: boolean }>,
): Promise<string | null> {
  if (scope.selector) {
    const hit = await narrowTo(objects, scope.selector, address);
    if (hit) return hit;
  }
  let chosen = scope.host;
  if (!chosen && scope.kind && scope.hostCandidates) {
    for (const h of scope.hostCandidates) {
      const hits = await objects
        .query(`${h.address} > ${scope.kind}`)
        .catch(() => [] as string[]);
      if (hits.includes(address)) {
        chosen = h;
        break;
      }
    }
  }
  if (chosen && scope.kind) {
    const host = await hostTarget(chosen);
    const selector = `${host.selector} > ${scope.kind}`;
    // A dry run (no oid written yet) cannot resolve; the shape is still
    // the one the binding will store.
    return (await narrowTo(objects, selector, address)) ?? selector;
  }
  return null;
}

// ------------------------------------------- list / struct values (§12.8)

/** The value a new item / an unset field starts from — the SDK's
 *  `defaultValueOf` (struct field defaults, the first enum member, 0, "",
 *  false, []). */
export function defaultValueOf(
  type: ShellValueType,
  row?: { default?: unknown; range?: { min?: number } },
): unknown {
  if (row?.default !== undefined) return structuredClone(row.default);
  switch (type.kind) {
    case "bool":
      return false;
    case "number":
      return row?.range?.min !== undefined && row.range.min > 0
        ? row.range.min
        : 0;
    case "length":
      return 0;
    case "color":
      return "Color/Black";
    case "enum":
      return type.members[0] ?? "";
    case "bounds":
      return [0, 0, 0, 0];
    case "transform":
      return [1, 0, 0, 1, 0, 0];
    case "point":
      return [0, 0];
    case "list":
      return [];
    case "map":
      return {};
    case "struct": {
      const out: Record<string, unknown> = {};
      for (const [name, f] of Object.entries(type.fields)) {
        if (f.default !== undefined) out[name] = structuredClone(f.default);
        else if (!f.optional) out[name] = defaultValueOf(f);
      }
      return out;
    }
    default:
      return "";
  }
}

type EditResult = { ok: true; value: unknown } | { ok: false; reason: string };

function withField(
  item: unknown,
  type: ShellValueType,
  field: string,
  value: unknown,
): EditResult {
  if (type.kind !== "struct")
    return { ok: false, reason: `a ${type.kind} has no fields` };
  const f = type.fields[field];
  if (!f && !type.open) {
    return {
      ok: false,
      reason: `no field "${field}" (${Object.keys(type.fields).join(", ")})`,
    };
  }
  if (f && !(value === null && f.optional)) {
    const why = checkArgs(f, value, field);
    if (why) return { ok: false, reason: why };
  }
  const base =
    item && typeof item === "object" && !Array.isArray(item)
      ? (item as Record<string, unknown>)
      : {};
  return { ok: true, value: { ...base, [field]: value } };
}

const isIndex = (n: unknown, len: number): n is number =>
  Number.isInteger(n) && (n as number) >= 0 && (n as number) < len;

/** Apply one edit to a list (or, for `fieldSet`, a struct) value — the
 *  host-side twin of plugin-sdk `applyValueEdit`, used when the host has
 *  no `editValue` door. Pure. */
export function applyValueEdit(
  current: unknown,
  edit: ShellValueEdit,
  type: ShellValueType,
): EditResult {
  if (edit.edit === "fieldSet") {
    if (type.kind !== "struct")
      return { ok: false, reason: `fieldSet needs a struct, not ${type.kind}` };
    return withField(
      current ?? defaultValueOf(type),
      type,
      edit.field,
      edit.value,
    );
  }
  if (type.kind !== "list")
    return { ok: false, reason: `${edit.edit} needs a list, not ${type.kind}` };
  const list = Array.isArray(current)
    ? [...current]
    : current == null
      ? []
      : null;
  if (!list) return { ok: false, reason: "the current value is not a list" };
  switch (edit.edit) {
    case "add": {
      if (type.maxItems !== undefined && list.length >= type.maxItems) {
        return {
          ok: false,
          reason: `the list is full (maxItems ${type.maxItems})`,
        };
      }
      const at = edit.index ?? list.length;
      if (!Number.isInteger(at) || at < 0 || at > list.length)
        return {
          ok: false,
          reason: `add: index ${at} is outside 0..${list.length}`,
        };
      list.splice(
        at,
        0,
        edit.item !== undefined ? edit.item : defaultValueOf(type.of),
      );
      return { ok: true, value: list };
    }
    case "remove":
      if (!isIndex(edit.index, list.length))
        return { ok: false, reason: `remove: no item ${edit.index}` };
      list.splice(edit.index, 1);
      return { ok: true, value: list };
    case "move": {
      if (!isIndex(edit.from, list.length) || !isIndex(edit.to, list.length)) {
        return {
          ok: false,
          reason: `move: ${edit.from} → ${edit.to} is outside 0..${list.length - 1}`,
        };
      }
      const [item] = list.splice(edit.from, 1);
      list.splice(edit.to, 0, item);
      return { ok: true, value: list };
    }
    case "itemSet": {
      if (!isIndex(edit.index, list.length))
        return { ok: false, reason: `itemSet: no item ${edit.index}` };
      if (edit.field === undefined) {
        list[edit.index] = edit.value;
        return { ok: true, value: list };
      }
      const r = withField(list[edit.index], type.of, edit.field, edit.value);
      if (!r.ok) return r;
      list[edit.index] = r.value;
      return { ok: true, value: list };
    }
  }
}

/** The items a list field shows, in DISPLAY order, each with its VALUE
 *  index (edits always name value indices). */
export function listItems(
  value: unknown,
  items?: ListPresentation,
): { index: number; item: unknown }[] {
  const list = Array.isArray(value) ? value : [];
  const out = list.map((item, index) => ({ index, item }));
  return items?.reversed ? out.reverse() : out;
}

/** One rendered sub-field of a struct value. */
export interface SubField {
  field: string;
  label: string;
  type: ShellValueType;
  presentation: FieldPresentation;
  props?: Record<string, unknown>;
}

/** A field type for an OPEN struct's undeclared field, read off a value. */
function inferredType(field: string, sample: unknown): ShellValueType {
  if (typeof sample === "boolean") return { kind: "bool" };
  if (typeof sample === "number")
    return /pct$|percent$/i.test(field)
      ? { kind: "number", unit: "percent" }
      : { kind: "number" };
  if (
    typeof sample === "string" &&
    (/color$/i.test(field) || sample.startsWith("Color/"))
  )
    return { kind: "color" };
  return { kind: "text" };
}

/** The sub-fields a struct value (or a struct list item) shows: the
 *  presentation's `fields` in order, else every declared field. An open
 *  struct's undeclared field is typed from the value it holds. */
export function subFieldsOf(
  type: ShellValueType,
  fields: readonly (string | SubFieldPresentation)[] | undefined,
  sample?: unknown,
): SubField[] {
  if (type.kind !== "struct") return [];
  const declared = type.fields;
  const names =
    fields ??
    Object.keys(declared).map((f) => f as string | SubFieldPresentation);
  const rec =
    sample && typeof sample === "object" && !Array.isArray(sample)
      ? (sample as Record<string, unknown>)
      : {};
  const out: SubField[] = [];
  for (const entry of names) {
    const p: SubFieldPresentation =
      typeof entry === "string" ? { field: entry } : entry;
    const t =
      declared[p.field] ??
      (type.open || !Object.keys(declared).length
        ? inferredType(p.field, rec[p.field])
        : null);
    if (!t) continue;
    out.push({
      field: p.field,
      label: p.label ?? p.field,
      type: t,
      presentation: {
        options: p.options,
        style: p.style,
        collection:
          typeof p.props?.collectionName === "string"
            ? p.props.collectionName
            : undefined,
      },
      props: p.props,
    });
  }
  return out;
}

/** The text that titles one list item: its `itemLabel` field, else "#n".
 *  A label that is a reference (a stop's `Color/u12`) reads as the name
 *  `names` gives it (R13, ADR 254); a bare string item (a colour group's
 *  member) is its own label. */
export function itemTitle(
  item: unknown,
  index: number,
  items?: ListPresentation,
  names?: ReadonlyMap<string, string>,
): string {
  const named = (v: string) => names?.get(v) ?? v;
  const key = items?.itemLabel;
  if (key && item && typeof item === "object") {
    const v = (item as Record<string, unknown>)[key];
    if (v !== undefined && v !== null && v !== "") return named(String(v));
  }
  if (typeof item === "string" && names?.has(item)) return named(item);
  return `#${index + 1}`;
}

/** The collection an item list's labels reference: the `collectionName`
 *  of the sub-field its `itemLabel` names, else the list's own
 *  `collectionName` (a list of bare references). */
export function itemLabelCollection(items?: ListPresentation): string | null {
  const key = items?.itemLabel;
  for (const f of items?.fields ?? []) {
    if (typeof f === "string" || f.field !== key) continue;
    const c = f.props?.collectionName;
    if (typeof c === "string") return c;
  }
  const own = (items as { collectionName?: unknown } | undefined)
    ?.collectionName;
  return typeof own === "string" ? own : null;
}

/** Which list edits a field offers: each defaults to on for a writable
 *  row; `add` also stops at `maxItems`. */
export function listAffordances(
  type: ShellValueType,
  length: number,
  writable: boolean,
  items?: ListPresentation,
): { add: boolean; remove: boolean; reorder: boolean } {
  const full =
    type.kind === "list" &&
    type.maxItems !== undefined &&
    length >= type.maxItems;
  return {
    add: writable && items?.add !== false && !full,
    remove: writable && items?.remove !== false,
    reorder: writable && items?.reorder !== false && length > 1,
  };
}
