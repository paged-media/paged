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

// ADR 323 — the ONE schema-driven property field.
//
// `<PropertyField path="frameStrokeWeight" />` reads its target's schema
// row (ADR 132) and renders the widget its `ValueType` calls for, reading
// and writing through `host.objects` (`useObjectProperty`). A core path
// and a plugin path render through the same component, so every panel
// built from it gets the same three affordances for free:
//
//   · "Bind to data…" (context menu) — hands paged.data a DURABLE target
//     (a selector over a Name or an `x-paged:oid` label, ADR 558/559),
//     the path and the schema row;
//   · a binding badge when a paged.data recipe targets the path;
//   · an "inferred" badge when the row's type was inferred rather than
//     probed (the SDK seam marks those until core publishes its schemas).
//
// Widgets REUSE the catalog leaves (same chrome, same `data-mixed` /
// seam semantics) for the types they already render; the remaining types
// (transform, point, list, ref, text, struct) get a typed text field that
// refuses input it cannot parse rather than coercing it.

import { useEffect, useId, useState } from "react";

import type { LeafProps } from "@paged-media/catalog";
import type { CollectionName, Value } from "@paged-media/client";
import {
  DraftTextarea,
  FieldLabel,
  IconButton,
  LabelledBy,
  NamedAs,
  SectionValue,
} from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";
import {
  formatLength,
  formatNumber,
  isLengthUnit,
  useDocumentUnit,
} from "@paged-media/ui";

import { Input } from "../components/ui/input";
import { useCollectionNames } from "./use-collection";
import { fieldDraftKey } from "./field-draft";
import {
  alignItemIds,
  followListEdit,
  mergeItemMembers,
  mergeMembers,
  rowKeys,
  type MergedMembers,
} from "./structured-items";
import {
  usePropertyProvenance,
  useResetProperty,
  withProvenance,
} from "./property-provenance";
import { LIST, SECTION } from "./messages";
import { useReportBound } from "./bound-count";
import { useOptionalCanvasClient } from "../state/canvas-client-context";
import {
  BoundsLeaf,
  CheckboxLeaf,
  CollectionSelectLeaf,
  SliderLeaf,
  ColorSwatchLeaf,
  LengthLeaf,
  NumericScrubLeaf,
  SelectLeaf,
  ToggleGroupLeaf,
  ToggleSwitchLeaf,
} from "./leaves";
import {
  Badges,
  ObjectFieldFrame,
  useObjectField,
  type BindScopeOf,
} from "./object-field";
import type { ObjectTarget } from "./object-model";
import type {
  ShellObjectWriteResult,
  ShellPropertySchema,
  ShellValueEdit,
  ShellValueType,
} from "./object-model-types";
import {
  formatValue,
  itemLabelCollection,
  itemTitle,
  applyValueEdit,
  listAffordances,
  listItems,
  optionValue,
  optionsFor,
  parseInput,
  subFieldsOf,
  widgetFor,
  fieldValueStateOf,
  type FieldOption,
  type FieldPresentation,
  type FieldState,
  type FieldWidget,
  type ListPresentation,
  type SubFieldPresentation,
} from "./property-field-model";

export interface PropertyFieldProps extends FieldPresentation {
  // `fields` (a struct row) and `items` (a list row) come with
  // FieldPresentation (§12.8).
  /** The ADR 132 path on the target's address kind. */
  path: string;
  label?: string;
  labelPosition?: "left" | "stack";
  scope?: "element" | "content";
  /** Explicit addresses instead of the selection (plugin objects, `doc`). */
  targets?: readonly string[];
  schemaKind?: string;
  /** Leaf chrome passthrough (icon, prefix, suffix, placeholder, layout,
   *  labels, count …). */
  chrome?: Record<string, unknown>;
  /** Offer "Bind to data…" (default: when the row is bindable). */
  bindable?: boolean;
  /** No `label`: label the row with the schema row's title (else the
   *  path). Plugin rows declared without a label use it. */
  autoLabel?: boolean;
  /** ADR 323 — how "Bind to data…" reaches a plugin object durably. */
  bindScope?: BindScopeOf;
  /** A row laid out ahead of the engine: render it only when the
   *  target's schema reports the row AND the running engine reads the
   *  path. Otherwise render nothing (not a disabled field). */
  hideUnreported?: boolean;
  /** Show where the value comes from (inherited, a local override with
   *  its reset, locked by an owner; Direct Layout §3, 11.21) beside it,
   *  from the engine's batched provenance read
   *  (catalog/property-provenance.ts). Off by default: a field over
   *  properties no style reaches has nothing to say. */
  provenance?: boolean;
}

/** `<address kind>|<path>` → does the running engine read the path?
 *  One engine per page, so an answer holds for the session. */
const engineReads = new Map<string, boolean>();

/** `frame` for `frame:u1`, `style:paragraph` for a paragraph style. */
function engineKindOf(address: string): string {
  const colon = address.indexOf(":");
  if (colon < 0) return address;
  const head = address.slice(0, colon);
  if (head !== "style") return head;
  const slash = address.indexOf("/", colon);
  return slash < 0 ? address : address.slice(0, slash);
}

/**
 * `hideUnreported`: is the row there? Two sources must agree. The
 * schema (`host.objects.schema`) types the field; the ENGINE is asked
 * directly (`RequestGet` on the first target), because the schema can
 * come from a catalog newer than the engine running in this page, and
 * an engine without the path answers `noSuchPath`.
 */
function useReported(
  enabled: boolean,
  path: string,
  row: ShellPropertySchema | null,
  address: string | undefined,
): boolean {
  const client = useOptionalCanvasClient();
  const key = enabled && address ? `${engineKindOf(address)}|${path}` : null;
  const [reads, setReads] = useState<boolean | null>(null);
  // Nothing to ask: no answer. Asked before: that answer (an answer holds
  // for the session, so it never changes once there). Both are set while
  // rendering (React's "storing information from previous renders"); the
  // effect only asks the engine what it has not answered yet.
  const asks = key !== null && !!client && !!address;
  const cached = asks ? engineReads.get(key) : undefined;
  if (!asks && reads !== null) setReads(null);
  if (cached !== undefined && reads !== cached) setReads(cached);
  useEffect(() => {
    if (!key || !client || !address || engineReads.has(key)) return;
    let cancelled = false;
    void client.send({ kind: "requestGet", payload: { address, path } }).then(
      (reply) => {
        const r = reply as {
          kind: string;
          payload?: { code?: string | null };
        };
        if (r.kind !== "propertyValue") return;
        const code = r.payload?.code ?? null;
        // No document, or an address that names nothing: no answer
        // about the path.
        if (
          code === "notFound" ||
          code === "noDocument" ||
          code === "badAddress"
        )
          return;
        engineReads.set(key, code !== "noSuchPath");
        if (!cancelled) setReads(code !== "noSuchPath");
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [key, client, address, path]);
  if (!enabled) return true;
  return row !== null && reads !== false;
}

const UNIT_SUFFIX: Record<string, string> = { percent: "%", deg: "°" };

/** Length paths that stay in points whatever the document unit (ADR 245). */
const POINT_PATH = /point.?size|font.?size|leading|baseline.?shift|weight/i;

function leafValue(
  type: ShellValueType,
  widget: string,
  value: unknown,
): Value | null {
  if (value === undefined) return null;
  // A definite NULL is a value, not "mixed": an unset length
  // (`Value::Length(None)`) or "no color" — the same wire shapes the
  // selection binding handed the leaves, so they keep their null-vs-mixed
  // distinction. Other widgets have no null face and show the em-dash.
  if (value === null) {
    switch (widget) {
      case "length":
      case "number":
      case "slider":
        return { type: "length", value: null } as unknown as Value;
      case "color":
        return { type: "colorRef", value: null } as Value;
      case "collection":
        return (
          type.kind === "color"
            ? { type: "colorRef", value: null }
            : { type: "text", value: "" }
        ) as Value;
      default:
        return null;
    }
  }
  switch (widget) {
    case "length":
    case "number":
    case "slider":
      return { type: "length", value } as Value;
    case "color":
      return { type: "colorRef", value } as Value;
    case "collection":
      return (
        type.kind === "color"
          ? { type: "colorRef", value }
          : { type: "text", value: String(value) }
      ) as Value;
    case "toggle":
    case "checkbox":
      return { type: "bool", value } as Value;
    case "bounds":
      return { type: "bounds", value } as Value;
    case "select":
    case "segments":
      return { type: "text", value: String(value) } as Value;
    default:
      void type;
      return null;
  }
}

/** A write's answer as a draft field's: true when it was applied (or said
 *  nothing), else the engine's reason, or false. */
function writeRefusal(result: unknown): string | boolean {
  if (!result || typeof result !== "object") return true;
  const r = result as { applied?: boolean; reason?: string };
  if (r.applied !== false) return true;
  return r.reason ? r.reason : false;
}

// The typed text field's own words (the Direct Layout brief's ch32 states:
// a refused entry says why next to the field; a value changed elsewhere
// while a draft was typed shows the original, the incoming value and the
// draft, and the user keeps one).
const TYPED = defineMessages("shell.typedField", {
  conflict: "Changed elsewhere while you were typing",
  original: "Original: {value}",
  incoming: "Now: {value}",
  yours: "Yours: {value}",
  keep: "Apply {value}",
  take: "Keep {value}",
  empty: "empty",
});

/** The typed text field for the types no catalog leaf renders. */
function TypedTextField({
  type,
  row,
  state,
  onCommit,
  disabled,
  placeholder,
}: {
  type: ShellValueType;
  row: ShellPropertySchema | null;
  state: FieldState;
  /** Writes the value; what it answers (the write's result) tells a
   *  multi-line field whether its draft was saved. */
  onCommit: ((value: unknown) => unknown) | null;
  disabled: boolean;
  placeholder?: string;
}) {
  const strings = useStrings();
  const messageId = useId();
  const shown = state.state === "value" ? formatValue(type, state.value) : "";
  const [draft, setDraft] = useState(shown);
  const [invalid, setInvalid] = useState<string | null>(null);
  // The value the draft began from. While nothing is typed a new value
  // shown replaces it (set while rendering, React's "storing information
  // from previous renders"); typed text is kept, and a new value then is a
  // change from elsewhere: a conflict the user resolves. `pending`: the
  // typed text was written, and its re-read is ours, not a conflict. Null
  // until the field has read its value: text typed before that begins from
  // the first value read, which nobody changed.
  const read = state.state === "none" ? null : shown;
  const [draftOf, setDraftOf] = useState(read);
  const [pending, setPending] = useState(false);
  const dirty = draft !== (draftOf ?? "");
  const settled = !dirty || pending;
  if (draftOf !== read && (settled || draftOf === null)) {
    setDraftOf(read);
    if (settled) {
      setDraft(shown);
      setInvalid(null);
      setPending(false);
    }
  }
  const conflict = dirty && !pending && draftOf !== null && draftOf !== shown;
  const restore = () => {
    setDraft(shown);
    setDraftOf(read);
    setInvalid(null);
    setPending(false);
  };
  /** Write the draft; a conflict is written only when the user keeps the
   *  draft (`force`), never over the incoming value by Enter or blur. */
  const commit = (force = false) => {
    if (!onCommit || (conflict && !force)) return;
    if (draft === shown) {
      restore();
      return;
    }
    const r = parseInput(type, draft, row ?? undefined);
    if (!r.ok) {
      setInvalid(r.reason);
      return;
    }
    setInvalid(null);
    setPending(true);
    void Promise.resolve(onCommit(r.value)).then((result) => {
      // Refused: the typed text stays, a draft again.
      if (writeRefusal(result) !== true) setPending(false);
    });
  };
  if (type.kind === "text" && type.multiline) {
    // A multi-line text row (HTML / CSS source, notes, a description): the
    // kit's draft field. It saves on blur or Cmd/Ctrl+Enter, Escape
    // reverts, Enter breaks the line, an input method's composition is
    // its own, and a save the engine refuses keeps the draft with a retry
    // (DL-11.04).
    return (
      <DraftTextarea
        value={shown}
        disabled={disabled}
        rows={4}
        placeholder={state.state === "mixed" ? "—" : (placeholder ?? "")}
        data-mixed={
          state.state === "mixed" || state.state === "none" ? "" : undefined
        }
        className="w-full resize-y rounded-[6px] border border-input bg-transparent px-2 py-1 font-mono text-ui"
        onCommit={(text) => {
          if (!onCommit) return false;
          const r = parseInput(type, text, row ?? undefined);
          if (!r.ok) return r.reason;
          return Promise.resolve(onCommit(r.value)).then((result) =>
            writeRefusal(result),
          );
        }}
      />
    );
  }
  const quoted = (v: string) => (v === "" ? strings.t(TYPED.empty) : v);
  return (
    <span className="block w-full min-w-0" data-typed-field="">
      <Input
        value={draft}
        disabled={disabled}
        placeholder={state.state === "mixed" ? "—" : (placeholder ?? "")}
        data-mixed={
          state.state === "mixed" || state.state === "none" ? "" : undefined
        }
        data-invalid={invalid ? "" : undefined}
        data-field-draft={dirty ? "" : undefined}
        data-field-conflict={conflict ? "" : undefined}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={invalid || conflict ? messageId : undefined}
        className={type.kind === "text" ? "pg-input" : "pg-input font-mono"}
        onChange={(e) => {
          setDraft(e.target.value);
          if (invalid) setInvalid(null);
        }}
        onBlur={() => commit()}
        onKeyDown={(e) => {
          // An input method composing text owns Enter and Escape: the
          // key completes or cancels the composition, never the field.
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter") commit();
          if (e.key === "Escape" && (dirty || invalid)) {
            e.stopPropagation();
            restore();
          }
        }}
      />
      {invalid ? (
        <span
          id={messageId}
          role="alert"
          data-typed-field-error=""
          className="mt-[2px] block text-note"
          style={{ color: "var(--status-error)" }}
        >
          {invalid}
        </span>
      ) : conflict ? (
        <span
          id={messageId}
          data-typed-field-conflict=""
          className="mt-[2px] block text-note"
        >
          <span role="alert" className="block font-semibold">
            {strings.t(TYPED.conflict)}
          </span>
          <span className="block" data-conflict-original="">
            {strings.t(TYPED.original, { value: quoted(draftOf) })}
          </span>
          <span className="block" data-conflict-incoming="">
            {strings.t(TYPED.incoming, { value: quoted(shown) })}
          </span>
          <span className="block" data-conflict-draft="">
            {strings.t(TYPED.yours, { value: quoted(draft) })}
          </span>
          <span className="flex gap-[10px]">
            <button
              type="button"
              data-conflict-keep-draft=""
              className="bg-transparent underline"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => commit(true)}
            >
              {strings.t(TYPED.keep, { value: quoted(draft) })}
            </button>
            <button
              type="button"
              data-conflict-take-incoming=""
              className="bg-transparent underline"
              onMouseDown={(e) => e.preventDefault()}
              onClick={restore}
            >
              {strings.t(TYPED.take, { value: quoted(shown) })}
            </button>
          </span>
        </span>
      ) : null}
    </span>
  );
}

// ------------------------------------------- list / struct values (§12.8)

/** One value of a known type as its widget, outside a schema row: a
 *  struct's field, a list's scalar item. Commits the raw value. */
function ValueControl({
  type,
  presentation,
  value,
  onCommit,
  label,
  chromeProps,
}: {
  type: ShellValueType;
  presentation: FieldPresentation;
  value: unknown;
  onCommit: ((value: unknown) => void) | null;
  label?: string;
  chromeProps?: Record<string, unknown>;
}) {
  const widget = widgetFor(type, presentation);
  const chrome: Record<string, unknown> = {
    ...(chromeProps ?? {}),
    ...(label ? { label, labelPosition: "left" } : {}),
  };
  if (
    (widget === "number" || widget === "slider") &&
    type.kind === "number" &&
    type.unit &&
    !chrome.suffix
  ) {
    const suffix = UNIT_SUFFIX[type.unit];
    if (suffix) chrome.suffix = suffix;
  }
  if (widget === "select" || widget === "segments")
    chrome.options = optionsFor(type, presentation);
  if (widget === "collection") {
    chrome.collectionName = presentation.collection;
    chrome.valueType = type.kind === "color" ? "colorRef" : "text";
  }
  const leafProps: LeafProps = {
    value: leafValue(type, widget, value),
    onCommit: onCommit
      ? (v: Value) => onCommit((v as { value?: unknown }).value ?? null)
      : undefined,
    props: chrome,
  };
  switch (widget) {
    case "length":
      return <LengthLeaf {...leafProps} />;
    case "number":
      return <NumericScrubLeaf {...leafProps} />;
    case "color":
      return <ColorSwatchLeaf {...leafProps} />;
    case "collection":
      return <CollectionSelectLeaf {...leafProps} />;
    case "toggle":
      return <ToggleSwitchLeaf {...leafProps} />;
    case "checkbox":
      return <CheckboxLeaf {...leafProps} />;
    case "slider":
      return <SliderLeaf {...leafProps} />;
    case "bounds":
      return <BoundsLeaf {...leafProps} />;
    case "select":
      return <SelectLeaf {...leafProps} />;
    case "segments":
      return <ToggleGroupLeaf {...leafProps} />;
    default:
      return (
        <LabelledRow label={label} adornment={null}>
          <TypedTextField
            type={type}
            row={null}
            state={
              chromeProps?.mixed === true
                ? { state: "mixed" }
                : value === undefined
                  ? { state: "none" }
                  : { state: "value", value }
            }
            onCommit={onCommit}
            disabled={!onCommit}
          />
        </LabelledRow>
      );
  }
}

type Edit = ((e: ShellValueEdit) => Promise<ShellObjectWriteResult>) | null;

/** The fields of ONE struct value, each committing a field edit. */
function StructFields({
  type,
  value,
  fields,
  onField,
  members,
}: {
  type: ShellValueType;
  value: unknown;
  fields?: readonly (string | SubFieldPresentation)[];
  onField: ((field: string, v: unknown) => void) | null;
  /** Several objects' struct (Direct Layout 11.31): a member they differ
   *  in reads Mixed, the others the value they share. */
  members?: MergedMembers | null;
}) {
  const mixed = members?.mixed;
  const rec =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  return (
    <div className="flex flex-col gap-1">
      {subFieldsOf(type, fields, members?.sample ?? value).map((f) => {
        const differs = mixed?.has(f.field) === true;
        return (
          <div
            key={f.field}
            data-struct-field={f.field}
            data-mixed={differs ? "" : undefined}
          >
            <ValueControl
              type={f.type}
              presentation={f.presentation}
              value={differs ? undefined : (rec[f.field] ?? null)}
              label={f.label}
              chromeProps={differs ? { ...f.props, mixed: true } : f.props}
              onCommit={onField ? (v) => onField(f.field, v) : null}
            />
          </div>
        );
      })}
    </div>
  );
}

const iconButton =
  "h-[24px] min-w-[24px] rounded-[4px] border border-input px-1 text-note leading-none disabled:opacity-40";

/** How many items a list shows at first, and adds each time it is asked. */
const ITEMS_SHOWN = 50;

/** A LIST value: its items (struct items as their fields, scalars as one
 *  widget), with add / remove / reorder. Every change is ONE edit = one
 *  batch = one undo step. */
function ItemsField({
  path,
  type,
  state,
  edit,
  items,
  collection,
  commit,
  label,
  adornment,
  targets,
}: {
  path: string;
  type: ShellValueType;
  state: FieldState;
  edit: Edit;
  /** Each object's own value, for per-member Mixed over several. */
  targets?: readonly ObjectTarget[];
  items?: ListPresentation;
  /** The collection a list of bare references picks from. */
  collection?: string;
  /** The field's whole-value write (a reference list read as text). */
  commit?: ((value: unknown) => unknown) | null;
  label?: string;
  adornment: React.ReactNode;
}) {
  const strings = useStrings();
  const of: ShellValueType = type.kind === "list" ? type.of : { kind: "text" };
  // Several objects whose lists differ only inside their items: each item
  // shows the members they share and Mixed for the others (11.31).
  const perItem =
    state.state === "mixed" && of.kind === "struct" && targets
      ? mergeItemMembers(targets.map((t) => t.value))
      : null;
  const read =
    state.state === "value"
      ? state.value
      : state.state === "absent"
        ? []
        : perItem && perItem.every((m) => m !== null)
          ? perItem.map((m) => m!.value)
          : null;
  // A list of references the engine reads as ONE text value, the ids
  // space-separated as IDML writes them (a colour group's swatches): shown
  // and edited as items, written back as that text.
  const refText = collection !== undefined && typeof read === "string";
  const value = refText ? (read as string).split(/\s+/).filter(Boolean) : read;
  const all = value === null ? [] : listItems(value, items);
  // A long list shows its beginning: each item is a row of controls.
  const [most, setMost] = useState(ITEMS_SHOWN);
  const shown = all.slice(0, most);
  const length = Array.isArray(value) ? value.length : 0;
  // Items that reference a collection's members are titled by the
  // member's name, not its id (R13, ADR 254).
  const names = useCollectionNames(
    (itemLabelCollection(items) ?? collection ?? null) as CollectionName | null,
  );
  const can = listAffordances(
    type,
    length,
    (refText ? Boolean(commit) : edit !== null) && value !== null,
    items,
  );
  // Each row's identity, carried through the edits this field sends: a
  // moved item keeps its row (Direct Layout 11.31).
  const [rowIds, setRowIds] = useState<readonly string[]>([]);
  const ids = alignItemIds(rowIds, length);
  const keys = rowKeys(Array.isArray(value) ? value : [], ids);
  const run = (e: ShellValueEdit) => {
    setRowIds(followListEdit(ids, e));
    if (refText) {
      const r = applyValueEdit(value, e, type);
      if (r.ok && commit) void commit((r.value as unknown[]).filter(Boolean));
      return;
    }
    if (edit) void edit(e);
  };
  return (
    <div
      className="flex flex-col gap-1"
      data-property-list={path}
      data-list-length={value === null ? undefined : length}
      data-mixed={
        state.state === "mixed" || state.state === "none" ? "" : undefined
      }
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-note" style={{ color: "var(--pg-muted-fg)" }}>
          {label}
          {adornment}
        </span>
        {can.add ? (
          <IconButton
            label={strings.t(LIST.addItem)}
            className={iconButton}
            data-list-add=""
            onClick={() =>
              run({
                edit: "add",
                ...(items?.newItem !== undefined
                  ? { item: structuredClone(items.newItem) }
                  : {}),
              })
            }
          >
            +
          </IconButton>
        ) : null}
      </div>
      {value === null ? (
        <span className="text-ui" data-list-empty="">
          —
        </span>
      ) : shown.length === 0 ? (
        <span
          className="text-note"
          style={{ color: "var(--pg-muted-fg)" }}
          data-list-empty=""
        >
          {strings.t(LIST.noItems)}
        </span>
      ) : (
        shown.map(({ index, item }, pos) => {
          const above = pos > 0 ? shown[pos - 1]!.index : null;
          const below = pos < all.length - 1 ? all[pos + 1]!.index : null;
          return (
            <div
              key={keys[index] ?? index}
              data-list-item={index}
              data-list-item-key={keys[index]}
              className="flex flex-col gap-1 rounded-[6px] border border-input p-1"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-note font-medium" data-list-item-title="">
                  {itemTitle(item, index, items, names)}
                </span>
                <span className="flex gap-1">
                  {can.reorder ? (
                    <>
                      <IconButton
                        label={strings.t(LIST.moveUp)}
                        className={iconButton}
                        data-list-move-up=""
                        disabled={above === null}
                        onClick={() =>
                          above !== null &&
                          run({ edit: "move", from: index, to: above })
                        }
                      >
                        ↑
                      </IconButton>
                      <IconButton
                        label={strings.t(LIST.moveDown)}
                        className={iconButton}
                        data-list-move-down=""
                        disabled={below === null}
                        onClick={() =>
                          below !== null &&
                          run({ edit: "move", from: index, to: below })
                        }
                      >
                        ↓
                      </IconButton>
                    </>
                  ) : null}
                  {can.remove ? (
                    <IconButton
                      label={strings.t(LIST.remove)}
                      className={iconButton}
                      data-list-remove=""
                      onClick={() => run({ edit: "remove", index })}
                    >
                      ×
                    </IconButton>
                  ) : null}
                </span>
              </div>
              {of.kind === "struct" ? (
                <StructFields
                  type={of}
                  value={item}
                  fields={items?.fields}
                  members={perItem?.[index]}
                  onField={
                    edit
                      ? (field, v) =>
                          run({ edit: "itemSet", index, field, value: v })
                      : null
                  }
                />
              ) : (
                <NamedAs name={`${label ?? strings.t(LIST.item)} ${index + 1}`}>
                  <ValueControl
                    type={
                      collection &&
                      of.kind !== "color" &&
                      of.kind !== "ref" &&
                      of.kind !== "text"
                        ? { kind: "text" }
                        : of
                    }
                    presentation={
                      collection ? { style: "collection", collection } : {}
                    }
                    value={item}
                    onCommit={
                      edit
                        ? (v) => run({ edit: "itemSet", index, value: v })
                        : null
                    }
                  />
                </NamedAs>
              )}
            </div>
          );
        })
      )}
      {all.length > shown.length ? (
        <button
          type="button"
          className="bg-transparent text-left text-note underline"
          data-list-more=""
          onClick={() => setMost(most + ITEMS_SHOWN)}
        >
          {strings.t(LIST.moreItems, { count: all.length - shown.length })}
        </button>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------- the field

export function PropertyField(props: PropertyFieldProps) {
  const { path, scope = "element" } = props;
  const strings = useStrings();
  const field = useObjectField({
    path,
    scope,
    targets: props.targets,
    schemaKind: props.schemaKind,
    targetRows: true,
  });
  // Renderer v2: a closed schema section counts its bound values.
  useReportBound(field.bound);
  const provenance = usePropertyProvenance(path, {
    addresses: field.addresses,
    scope,
    enabled: props.provenance === true,
    lock: props.targets === undefined,
  });
  const reset = useResetProperty(provenance);

  const row = field.row;
  const reported = useReported(
    props.hideUnreported === true,
    path,
    row,
    field.addresses[0],
  );
  if (!reported) return null;
  // No row yet (schema loading, or no model): render as the field's
  // nominal widget, disabled — never a guessed type that might write.
  const type: ShellValueType = row?.type ?? { kind: "text" };
  const widget = widgetFor(type, props);
  const options = optionsFor(type, props, row?.nullable === true);
  const state = field.state;

  // ADR 023: `absent` is a SEAM only when an edit-context provider says
  // so. Core answering `absent` means "this kind carries no such entry"
  // (a text frame has no end cap): that reads as the em-dash, like the
  // selection binding always showed it, not as a disabled seam.
  const seam =
    state.state === "refused" ||
    (state.state === "absent" && field.provider !== null);
  const write = row && field.commit && !seam ? field.commit : null;
  const commitLeaf = write
    ? (v: Value, options?: { coalesce?: string }) => {
        const raw = (v as { value?: unknown }).value ?? null;
        // A select's option: the clear option of a nullable row writes
        // null, a number row's numeric option the number. The write's
        // promise goes back to the caller: a scrub's step waits for it
        // (catalog/scrub-preview.ts).
        return write(
          (widget === "select" || widget === "segments") &&
            typeof raw === "string"
            ? optionValue(type, raw, row?.nullable === true)
            : raw,
          options,
        );
      }
    : undefined;

  const label =
    props.label ??
    (props.autoLabel ? (row?.title ?? humanizePath(path)) : undefined);
  // A numeric widget is the one numeric field: it carries the bound badge
  // in the field (UXI-PNL-011) and reads "Mixed" (UXI-PNL-008); the label
  // keeps the inferred badge only.
  const numeric =
    widget === "length" || widget === "number" || widget === "slider";
  // Over several objects a numeric entry previews per object: each one's
  // name, its value before and after, and the locked ones it skips
  // (Direct Layout 11.15). Only numbers preview; a target with no number
  // (not applicable) is left out of it.
  const lockedAt = new Set(
    field.targets.filter((t) => t.locked).map((t) => t.address),
  );
  const previewTargets =
    numeric && field.targets.length > 1
      ? field.targets.flatMap((t, i) =>
          t.value.kind === "value" && typeof t.value.value === "number"
            ? [
                {
                  id: t.address,
                  name:
                    t.name ?? strings.t(LIST.targetUnnamed, { index: i + 1 }),
                  value: t.value.value,
                  ...(t.locked ? { locked: true } : {}),
                },
              ]
            : [],
        )
      : null;
  const chrome: Record<string, unknown> = {
    ...(props.chrome ?? {}),
    ...(label ? { label } : {}),
    ...(props.labelPosition ? { labelPosition: props.labelPosition } : {}),
    ...(seam ? { seam: true } : {}),
    // The numeric field says "Bound to <source>" itself; its value is
    // the binding's.
    ...(numeric && field.bound ? { bound: field.binding?.query || true } : {}),
    ...(numeric && state.state === "mixed" ? { mixed: true } : {}),
    // A select over targets that differ says "Mixed", where one without a
    // value keeps the em-dash (Direct Layout 11.05).
    ...(widget === "select" && state.state === "mixed" ? { mixed: true } : {}),
    // A core write carries the scrub's coalesce key, so a scrub previews
    // it as one undo step (ADR 1216, engine ADR 1304); an edit context's
    // write commits on release only.
    ...(numeric && field.provider === null && write
      ? { previewable: true }
      : {}),
    ...(numeric && field.commitEach
      ? {
          // A locked target is skipped, by name (Direct Layout 11.15): the
          // field's preview says so before the edit, and the write leaves
          // it alone.
          commitEach: (next: (current: Value | null) => Value | null) => {
            void field.commitEach?.((raw, address) => {
              if (lockedAt.has(address)) return undefined;
              const out = next(
                typeof raw === "number"
                  ? ({ type: "length", value: raw } as Value)
                  : null,
              );
              return out === null
                ? undefined
                : (out as { value?: unknown }).value;
            });
          },
        }
      : {}),
    ...(numeric && previewTargets ? { targets: previewTargets } : {}),
    // A checkbox over targets that differ: Mixed, and which is which.
    ...(widget === "checkbox" && state.state === "mixed"
      ? {
          mixed: true,
          differences: field.targets.flatMap((t, i) =>
            t.value.kind === "value" && typeof t.value.value === "boolean"
              ? [
                  {
                    name:
                      t.name ?? strings.t(LIST.targetUnnamed, { index: i + 1 }),
                    checked: t.value.value,
                  },
                ]
              : [],
          ),
        }
      : {}),
    // One draft of this property over these targets, whichever view of it
    // is typed in (catalog/field-draft.ts).
    ...(numeric && field.addresses.length > 0
      ? { draftKey: fieldDraftKey(path, field.addresses) }
      : {}),
  };
  if (
    (widget === "number" || widget === "slider") &&
    type.kind === "number" &&
    type.unit &&
    !chrome.suffix
  ) {
    const suffix = UNIT_SUFFIX[type.unit];
    if (suffix) chrome.suffix = suffix;
  }
  // ADR 245 — geometry follows the document unit; a type size, leading,
  // baseline shift or weight keeps points, as InDesign's separate Type and
  // Stroke units do.
  if (widget === "length" && !chrome.unit && POINT_PATH.test(path))
    chrome.unit = "pt";
  if (widget === "select" || widget === "segments") chrome.options = options;
  if (widget === "collection") {
    chrome.collectionName = props.collection;
    chrome.valueType = type.kind === "color" ? "colorRef" : "text";
  }

  // The value's standing beside it, in the kit's words; a locked value
  // cannot be edited here.
  const standing = fieldValueStateOf(withProvenance(state, provenance), (v) =>
    typeof v === "number"
      ? [
          formatNumber(v, 2),
          (chrome.unit as string | undefined) ??
            (chrome.suffix as string | undefined),
        ]
          .filter(Boolean)
          .join(" ")
      : String(v),
  );
  // Mixed goes too: the field names it with its count (Direct Layout ch32).
  if (numeric && !seam && standing) {
    chrome.fieldState = standing;
    if (reset && standing.state === "local") chrome.onReset = () => reset();
  }
  // A numeric field shows its standing (and its reset) in the field; any
  // other widget beside its label (Direct Layout 11.21).
  const labelStanding =
    !numeric && !seam && standing && standing.state !== "mixed"
      ? standing
      : null;
  const adornment = (
    <Badges
      bound={numeric ? false : field.bound}
      binding={field.binding}
      inferred={field.inferred}
      standing={labelStanding}
      onReset={labelStanding?.state === "local" ? reset : null}
    />
  );
  if (label) chrome.labelAdornment = adornment;

  // Unset (a definite null) on a row with a default shows the default —
  // an untouched frame's opacity is 100 % (the length leaf drew the null
  // as "0 %"), an unset arrowhead is "None". An enum core reports unset as
  // "" (no member) reads the same.
  const shown =
    state.state === "value" &&
    (state.value === null || (state.value === "" && type.kind === "enum")) &&
    row?.default !== undefined &&
    row.default !== null
      ? row.default
      : state.state === "value"
        ? state.value
        : null;
  const value =
    state.state === "value"
      ? leafValue(type, widget, shown)
      : // `absent` stays the em-dash: core answers it both for "never set"
        // and for "this kind carries no such entry" (a text frame has no
        // end cap), and a default would claim a cap the frame lacks.
        null;
  const leafProps: LeafProps = { value, onCommit: commitLeaf, props: chrome };

  // A struct over several objects that differ: per member (11.31).
  const members =
    widget === "struct" && state.state === "mixed"
      ? mergeMembers(field.targets.map((t) => t.value))
      : null;
  // A draft belongs to its targets (catalog/field-draft.ts): another
  // target set is another field, so text typed for the last one is never
  // shown, or committed, as this one's. Its draft stays in the store, with
  // its own target, for when that target is shown again.
  const draftKey =
    typeof chrome.draftKey === "string" ? chrome.draftKey : undefined;
  let control: React.ReactNode;
  switch (widget) {
    case "length":
      control = <LengthLeaf key={draftKey} {...leafProps} />;
      break;
    case "number":
      control = <NumericScrubLeaf key={draftKey} {...leafProps} />;
      break;
    case "color":
      control = <ColorSwatchLeaf {...leafProps} />;
      break;
    case "collection":
      control = <CollectionSelectLeaf {...leafProps} />;
      break;
    case "toggle":
      control = <ToggleSwitchLeaf {...leafProps} />;
      break;
    case "checkbox":
      control = <CheckboxLeaf {...leafProps} />;
      break;
    case "slider":
      control = <SliderLeaf {...leafProps} />;
      break;
    case "bounds":
      control = <BoundsLeaf {...leafProps} />;
      break;
    case "select":
      control = <SelectLeaf {...leafProps} />;
      break;
    case "segments":
      control = <ToggleGroupLeaf {...leafProps} />;
      break;
    case "items":
      control = (
        <ItemsField
          path={path}
          type={type}
          state={state}
          edit={write ? field.edit : null}
          items={props.items}
          collection={props.collection}
          commit={write}
          label={label}
          adornment={adornment}
          targets={field.targets}
        />
      );
      break;
    case "struct":
      control = (
        <LabelledRow label={label} adornment={adornment}>
          <div
            data-property-struct={path}
            data-mixed={
              state.state === "mixed" || state.state === "none" ? "" : undefined
            }
          >
            <StructFields
              type={type}
              value={
                state.state === "value" ? state.value : (members?.value ?? null)
              }
              members={members}
              fields={props.fields}
              onField={
                write && field.edit && (state.state !== "mixed" || members)
                  ? (f, v) =>
                      void field.edit!({ edit: "fieldSet", field: f, value: v })
                  : null
              }
            />
          </div>
        </LabelledRow>
      );
      break;
    default:
      control = (
        <LabelledRow label={label} adornment={adornment}>
          <TypedTextField
            // Typed text belongs to its targets, as a numeric draft does.
            key={fieldDraftKey(path, field.addresses)}
            type={type}
            row={row}
            state={state}
            onCommit={write ? (v) => write(v) : null}
            disabled={!write}
            placeholder={
              typeof props.chrome?.placeholder === "string"
                ? props.chrome.placeholder
                : undefined
            }
          />
        </LabelledRow>
      );
  }

  return (
    <ObjectFieldFrame
      field={field}
      bindable={props.bindable}
      bindScope={props.bindScope}
      badges={!label}
    >
      <SummaryValue
        widget={widget}
        type={type}
        mixed={state.state === "mixed"}
        value={state.state === "value" ? shown : null}
        unit={chrome.unit}
        suffix={chrome.suffix}
        prefix={chrome.prefix}
        options={options}
        words={label}
        briefWords={chrome.briefWords}
        resting={chrome.resting}
      />
      {label ? (
        control
      ) : (
        // No visible label (an icon chip, a cell): the control is named
        // after the row's title, unless an enclosing row names it.
        <NamedAs name={row?.title ?? humanizePath(path)} fallback>
          {control}
        </NamedAs>
      )}
    </ObjectFieldFrame>
  );
}

/** DL-11.02 — the field's value as it shows it ("12 pt", "On", the
 *  option's label), for a closed section's summary, and its cell's text
 *  for the grid it is in (DL-11.01). Nothing for a value a word cannot
 *  say (a colour, bounds, a list). */
function SummaryValue(props: {
  widget: FieldWidget;
  type: ShellValueType;
  mixed: boolean;
  value: unknown;
  unit: unknown;
  suffix: unknown;
  prefix: unknown;
  options: FieldOption[];
  words?: string;
  /** Its words in the section's short form (`briefWords`), and the values
   *  that say nothing there beside zero, off and none (`resting`). */
  briefWords: unknown;
  resting: unknown;
}) {
  const strings = useStrings();
  const docUnit = useDocumentUnit();
  const { widget, value } = props;
  const flag = widget === "toggle" || widget === "checkbox";
  const resting =
    !props.mixed &&
    (value === 0 ||
      value === "" ||
      (flag && value !== true) ||
      (Array.isArray(props.resting) && props.resting.includes(value)));
  let text: string | null = null;
  if (props.mixed) text = strings.t(SECTION.mixed);
  else if (value === null || value === undefined) text = null;
  else if (widget === "length" && typeof value === "number")
    text = formatLength(value, isLengthUnit(props.unit) ? props.unit : docUnit);
  else if (
    (widget === "number" || widget === "slider") &&
    typeof value === "number"
  )
    text =
      formatValue(props.type, value) +
      (typeof props.suffix === "string" && props.suffix
        ? ` ${props.suffix}`
        : "");
  else if (widget === "toggle" || widget === "checkbox")
    text = strings.t(value ? SECTION.on : SECTION.off);
  else if (widget === "select" || widget === "segments") {
    const option = props.options.find((o) => o.value === String(value));
    text = option?.label ?? String(value);
  } else if (widget === "text" && typeof value === "string")
    text = value.split("\n")[0]!.slice(0, 40) || null;
  // The cell shows its prefix too ("Start 2"): a grid sizes by both.
  const cell =
    text !== null && typeof props.prefix === "string" && props.prefix
      ? `${props.prefix} ${text}`
      : undefined;
  return (
    <SectionValue
      words={props.words}
      text={text}
      cell={cell}
      // A switch that is on says its name alone.
      brief={flag && !props.mixed ? "" : undefined}
      briefWords={
        typeof props.briefWords === "string" ? props.briefWords : undefined
      }
      resting={resting}
    />
  );
}

function LabelledRow({
  label,
  adornment,
  children,
}: {
  label?: string;
  adornment: React.ReactNode;
  children: React.ReactNode;
}) {
  // The label names the row's controls (the panel kit's LabelledBy).
  const labelId = useId();
  if (!label) return <>{children}</>;
  return (
    <div className="pg-field">
      <FieldLabel id={labelId} className="pg-field-name">
        {label}
        {adornment}
      </FieldLabel>
      <div className="min-w-0">
        <LabelledBy id={labelId} text={label}>
          {children}
        </LabelledBy>
      </div>
    </div>
  );
}

/** The catalog leaf (`paged.input.property`): a composition node names
 *  the PATH in props, not a `selectionProperty` binding — the type comes
 *  from the schema, the value from `host.objects`. */
export function PropertyFieldLeaf({ props }: LeafProps) {
  const {
    path,
    label,
    labelPosition,
    scope,
    targets,
    schemaKind,
    options,
    style,
    bindable,
    collectionName,
    fields,
    items,
    hideUnreported,
    provenance,
    ...chrome
  } = props as Record<string, unknown>;
  if (typeof path !== "string") {
    return (
      <span
        className="text-ui text-destructive"
        data-catalog-invalid="paged.input.property"
      >
        paged.input.property needs a path
      </span>
    );
  }
  return (
    <PropertyField
      path={path}
      label={typeof label === "string" ? label : undefined}
      labelPosition={
        labelPosition === "stack" || labelPosition === "left"
          ? labelPosition
          : undefined
      }
      scope={scope === "content" ? "content" : "element"}
      targets={Array.isArray(targets) ? (targets as string[]) : undefined}
      schemaKind={typeof schemaKind === "string" ? schemaKind : undefined}
      options={
        Array.isArray(options)
          ? (options as FieldPresentation["options"])
          : undefined
      }
      style={
        style === "segments" ||
        style === "select" ||
        style === "collection" ||
        style === "checkbox" ||
        style === "slider"
          ? style
          : undefined
      }
      collection={
        typeof collectionName === "string" ? collectionName : undefined
      }
      bindable={typeof bindable === "boolean" ? bindable : undefined}
      fields={
        Array.isArray(fields)
          ? (fields as FieldPresentation["fields"])
          : undefined
      }
      items={
        items && typeof items === "object"
          ? (items as ListPresentation)
          : undefined
      }
      hideUnreported={hideUnreported === true}
      provenance={provenance === true}
      chrome={chrome}
    />
  );
}

/** A label for a row that declares none and whose schema row has no
 *  title: the path, read as words. Plugin panels declared this way showed
 *  the raw keys — "fileName", "recordCount", "radiusPt", "blendMode". */
export function humanizePath(path: string): string {
  const last =
    path
      .split(/[./]/)
      .filter((p) => p && p !== "[]")
      .pop() ?? path;
  const key = last.replace(/\[\]$/, "");
  const unit = key.match(/(Pt|Deg|Px|Pct)$/);
  const base = unit ? key.slice(0, -unit[1].length) : key;
  const words = base
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase()
    .split(" ")
    .map((w) => (ACRONYMS.has(w) ? w.toUpperCase() : w))
    .join(" ");
  const text = words.charAt(0).toUpperCase() + words.slice(1);
  const suffix = unit ? PATH_UNIT_SUFFIX[unit[1]] : "";
  return suffix ? `${text} (${suffix})` : text;
}

const ACRONYMS = new Set([
  "url",
  "sql",
  "id",
  "css",
  "html",
  "rgb",
  "cmyk",
  "pdf",
  "csv",
  "json",
  "xml",
  "ui",
]);
const PATH_UNIT_SUFFIX: Record<string, string> = {
  Pt: "pt",
  Deg: "°",
  Px: "px",
  Pct: "%",
};
