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

// Inspector P1 — structured property panel for the selected
// element. Reads `ElementProperties` from the worker, dispatches
// edits through the generic `SetElementProperty` mutation, and
// re-fetches on every `mutationApplied` / `undoApplied` /
// `redoApplied` so the displayed values stay live (A1 from
// the original inspector concept §A1-A4 (not published)).
//
// v1 covers frame-level properties only — bounds, transform, fill,
// stroke colour, stroke weight, opacity. Story / paragraph /
// character / object-style edits are added as the apply layer's
// supported (NodeId, PropertyPath) combinations expand.
//
// ADR 323 — every row whose path has a schema row on the element's
// address kind renders as a schema-driven `PropertyField` (type from the
// row, reads/writes through `host.objects`, "Bind to data…" + badges).
// A path the schema does not carry (a wire-only struct) keeps the legacy
// editor and is marked `data-schema="none"`, so the gap stays visible.
//
// Direct Layout 22.09 (ADR 1248): All properties and bindings. Values,
// their source and inheritance come first: every schema row shows its
// standing (a local override with its reset, a value from a style), the
// text selection's character metrics lead when text is selected, and the
// active row (clicked or focused) opens its detail: the local value, the
// source, a bound value's query, column and resolved value, and the
// property path with Copy (inspector-detail.tsx). The Bindings tab lists
// the selection's data bindings. "All properties" from a field's
// right-click menu lands here on that field: its row is the active one,
// unfiltered, and its control has focus.

import { useEffect, useRef, useState, type ReactNode } from "react";

import {
  BoundsInput,
  ColorPicker,
  LengthInput,
  NumberInput,
} from "@paged-media/ui";
import {
  PropertyField,
  useCanvasClient,
  useContentSelection,
  useObjectModel,
  useSelection,
  useStoryRange,
} from "@paged-media/shell";
import { usePropertyReveal } from "@paged-media/shell/state/property-reveal";

import type {
  ElementId,
  ElementProperties,
  PropertyEntry,
  PropertyPath,
  Value,
} from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";
import { defineMessages, useStrings, type Strings } from "@paged-media/strings";

import {
  columnOf,
  InspectorDetail,
  useSelectionBindings,
  type BindingsRead,
} from "./inspector-detail";

const M = defineMessages("app.inspectorPanel", {
  empty: "Select an element or text to inspect.",
  loading: "Loading…",
  filter: "Find a field or property path",
  properties: "Properties",
  bindings: "Bindings",
  characterMetrics: "Character metrics",
  fontStyle: "Font style",
  size: "Size",
  leading: "Leading",
  tracking: "Tracking",
  noData: "No data is connected to this document.",
  noBindings: "Nothing in the selection is bound to data.",
  bindingsFailed: "The bindings could not be read: {reason}",
  bindingsLoading: "Reading the bindings…",
  bindingRow: "{path} ← {query} · {column}",
  footer: "element {id} · re-fetched on mutation",
  unsupported: "unsupported: {type}",
  bounds: "Bounds",
  transform: "Transform",
  fill: "Fill",
  stroke: "Stroke",
  weight: "Weight",
  opacity: "Opacity",
  fillRule: "Fill rule",
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PanelProps = any;

/** The character metrics a text selection leads with. */
const TEXT_ROWS: readonly { path: PropertyPath; label: keyof typeof M }[] = [
  { path: "characterFontStyle", label: "fontStyle" },
  { path: "characterFontSize", label: "size" },
  { path: "characterLeading", label: "leading" },
  { path: "characterTracking", label: "tracking" },
];

type Tab = "properties" | "bindings";
type Active = { path: string; scope: "element" | "content" } | null;

export function InspectorPanel(_: PanelProps) {
  const strings = useStrings();
  const client = useCanvasClient();
  const { elementSelection } = useSelection();
  const { contentSelection } = useContentSelection();
  const target = elementSelection.length === 1 ? elementSelection[0] : null;
  const text = contentSelection !== null;
  const [props, setProps] = useState<ElementProperties | null>(null);
  // Panel-gallery pass — the raw inspector's filter input.
  const [filter, setFilter] = useState("");
  const [tab, setTab] = useState<Tab>("properties");
  // The row whose detail shows: the one last clicked or focused.
  const [active, setActive] = useState<Active>(null);
  // ADR 323 — which of the element's paths have a schema row.
  const model = useObjectModel();
  const [schemaPaths, setSchemaPaths] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const address = model && target ? model.addressOf(target) : null;
  // The text selection's own address: a binding on the selected words.
  const range = useStoryRange(contentSelection);
  const textAddress = model && range ? model.addressOf(range) : null;
  const bindings = useSelectionBindings(
    [address, textAddress].filter((a): a is string => a !== null),
  );
  const root = useRef<HTMLDivElement>(null);
  const { request, store: reveal } = usePropertyReveal();
  // No model or no target, no schema rows and no values (set while
  // rendering, not from the effects that read them).
  if ((!model || !target) && schemaPaths.size > 0) setSchemaPaths(new Set());
  if (!target && props !== null) setProps(null);
  useEffect(() => {
    if (!model || !target) return;
    let cancelled = false;
    void model.objects
      .schema(model.addressOf(target))
      .then((rows) => {
        if (!cancelled) setSchemaPaths(new Set(rows.map((r) => r.path)));
      })
      .catch(() => {
        if (!cancelled) setSchemaPaths(new Set());
      });
    return () => {
      cancelled = true;
    };
  }, [model, target]);

  // Re-fetch on selection change OR when the document mutates so the
  // values stay live (A1). The worker pushes mutationApplied /
  // undoApplied / redoApplied after any committed mutation; either
  // edge invalidates our cached snapshot.
  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    const fetch = () => {
      void client
        .elementProperties(target)
        .then((next) => {
          if (!cancelled) setProps(next);
        })
        .catch(() => {
          if (!cancelled) setProps(null);
        });
    };
    fetch();
    const off = onDocumentChange(client, fetch);
    return () => {
      cancelled = true;
      off();
    };
  }, [client, target?.kind, target?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!target && !text) {
    return (
      <div className="p-3 text-sm text-muted-foreground" data-inspector="empty">
        {strings.t(M.empty)}
      </div>
    );
  }
  if (target && !props) {
    return (
      <div
        className="p-3 text-sm text-muted-foreground"
        data-inspector="loading"
      >
        {strings.t(M.loading)}
      </div>
    );
  }

  // Direct Layout 22.09 — the field All properties was opened from, once
  // its row is here: active, unfiltered (set while rendering).
  const landing: Active =
    request === null
      ? null
      : text && TEXT_ROWS.some((r) => r.path === request.path)
        ? { path: request.path, scope: "content" }
        : props?.entries.some((e) => e.path === request.path)
          ? { path: request.path, scope: "element" }
          : null;
  if (
    landing &&
    (active?.path !== landing.path || active.scope !== landing.scope)
  )
    setActive(landing);
  if (landing && filter !== "") setFilter("");
  if (landing && tab !== "properties") setTab("properties");

  const q = filter.trim().toLowerCase();
  const matches = (path: string, label: string) =>
    !q || path.toLowerCase().includes(q) || label.toLowerCase().includes(q);
  const entries = props
    ? props.entries.filter((e) =>
        matches(e.path, labelForPath(strings, e.path)),
      )
    : [];
  const textRows = text
    ? TEXT_ROWS.filter((r) => matches(r.path, strings.t(M[r.label])))
    : [];

  const idText = target ? idTextOf(target) : "";
  const row = (
    path: string,
    scope: "element" | "content",
    children: ReactNode,
  ) => {
    const isActive = active?.path === path && active.scope === scope;
    return (
      <div
        key={`${scope}:${path}`}
        data-property={path}
        data-schema="row"
        data-property-scope={scope}
        aria-current={isActive ? "true" : undefined}
        onFocusCapture={() => setActive({ path, scope })}
        onPointerDownCapture={() => setActive({ path, scope })}
      >
        {children}
        {isActive && (
          <InspectorDetail path={path} scope={scope} bindings={bindings} />
        )}
      </div>
    );
  };

  return (
    <div ref={root} className="p-3 space-y-3 text-sm" data-inspector="ready">
      <LandOnField
        root={root}
        landing={landing}
        serial={request?.serial ?? null}
        onLanded={(serial) => reveal.done(serial)}
      />
      {target && props && <Header kind={props.kind} id={idText} />}
      <div role="tablist" className="flex gap-1" data-inspector-tabs="">
        {(["properties", "bindings"] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            data-inspector-tab={t}
            onClick={() => setTab(t)}
            className="h-[24px] rounded-[5px] px-2 text-xs"
            style={tab === t ? { background: "var(--pg-muted)" } : undefined}
          >
            {strings.t(t === "properties" ? M.properties : M.bindings)}
          </button>
        ))}
      </div>
      {tab === "bindings" ? (
        <BindingsList bindings={bindings} />
      ) : (
        <>
          {/* Gallery filter — narrows the raw property rows. */}
          <label
            className="flex items-center gap-2 h-[30px] px-2.5 rounded-[7px] text-muted-foreground"
            style={{ background: "var(--pg-muted)" }}
          >
            <input
              placeholder={strings.t(M.filter)}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              data-inspector-filter
              className="flex-1 bg-transparent outline-none text-xs text-foreground"
            />
          </label>
          {textRows.length > 0 && (
            <section className="space-y-2" data-inspector-text="">
              <h3 className="text-[11px] font-medium text-muted-foreground">
                {strings.t(M.characterMetrics)}
              </h3>
              {textRows.map((r) =>
                row(
                  r.path,
                  "content",
                  <PropertyField
                    path={r.path}
                    scope="content"
                    label={strings.t(M[r.label])}
                    provenance
                  />,
                ),
              )}
            </section>
          )}
          <div className="space-y-2">
            {target &&
              entries.map((entry) =>
                schemaPaths.has(entry.path) ? (
                  row(
                    entry.path,
                    "element",
                    <PropertyField
                      path={entry.path}
                      label={labelForPath(strings, entry.path)}
                      provenance
                    />,
                  )
                ) : (
                  <PropertyRow
                    key={entry.path}
                    entry={entry}
                    onCommit={(next) =>
                      commit(client, target, entry.path, next)
                    }
                  />
                ),
              )}
          </div>
          {target && (
            <div className="pg-value text-[10px] text-muted-foreground pt-2 border-t border-input">
              {strings.t(M.footer, { id: idText })}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Focuses the control of the row All properties was asked to land on,
 *  once that row is rendered, and answers the request. */
function LandOnField({
  root,
  landing,
  serial,
  onLanded,
}: {
  root: { readonly current: HTMLElement | null };
  landing: Active;
  serial: number | null;
  onLanded: (serial: number) => void;
}) {
  const path = landing?.path ?? null;
  const scope = landing?.scope ?? null;
  useEffect(() => {
    if (serial === null || path === null || scope === null) return;
    const row = root.current?.querySelector<HTMLElement>(
      `[data-property="${path}"][data-property-scope="${scope}"]`,
    );
    if (!row) return;
    row
      .querySelector<HTMLElement>(
        "input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [role='switch'], button:not([disabled])",
      )
      ?.focus();
    row.scrollIntoView?.({ block: "nearest" });
    onLanded(serial);
  }, [root, path, scope, serial, onLanded]);
  return null;
}

function idTextOf(target: ElementId): string {
  // After SDK Phase 3, ElementId.id can be a struct
  // (StoryRange) instead of a string. Render the address
  // textually so the header keeps showing *something*.
  return typeof target.id === "string"
    ? target.id
    : "start" in target.id
      ? `${target.id.story_id}@${target.id.start}..${target.id.end}`
      : // W3.A1 — table-scoped addresses (table / cell) joined the
        // structured-id union; render their parts textually too.
        "row" in target.id
        ? `${target.id.story_id}/${target.id.table_id}[${target.id.row},${target.id.col}]`
        : `${target.id.story_id}/${target.id.table_id}`;
}

/** The selection's data bindings: each path with its query and column. */
function BindingsList({ bindings }: { bindings: BindingsRead }) {
  const strings = useStrings();
  const note = (text: string, hook: string) => (
    <p className="text-xs text-muted-foreground" data-inspector-bindings={hook}>
      {text}
    </p>
  );
  switch (bindings.state) {
    case "none":
      return note(strings.t(M.noData), "none");
    case "loading":
      return note(strings.t(M.bindingsLoading), "loading");
    case "failed":
      return note(
        strings.t(M.bindingsFailed, { reason: bindings.reason }),
        "failed",
      );
    case "ready":
      if (bindings.list.length === 0)
        return note(strings.t(M.noBindings), "empty");
      return (
        <ul className="space-y-1" data-inspector-bindings="ready">
          {bindings.list.map((b) => (
            <li key={b.id} className="text-xs" data-inspector-binding={b.path}>
              {strings.t(M.bindingRow, {
                path: b.path,
                query: b.query,
                column: columnOf(b.expr),
              })}
            </li>
          ))}
        </ul>
      );
  }
}

function Header(props: { kind: string; id: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 pb-2 border-b border-input">
      <span className="font-medium" data-inspector-kind>
        {props.kind}
      </span>
      <span className="text-xs text-muted-foreground" data-inspector-id>
        {props.id}
      </span>
    </div>
  );
}

function PropertyRow(props: {
  entry: PropertyEntry;
  onCommit: (next: Value) => void;
}) {
  const { entry, onCommit } = props;
  const strings = useStrings();
  return (
    <div
      className="grid grid-cols-[8rem_1fr] items-center gap-2"
      data-property={entry.path}
      data-schema="none"
    >
      <label className="text-xs text-muted-foreground">
        {labelForPath(strings, entry.path)}
      </label>
      {entry.value === null || entry.value === undefined ? (
        // SDK Phase 3 — `PropertyEntry.value: Option<Value>` lands a
        // `null` when the read snapshot can't pick a single winner
        // (e.g. a `NodeId::StoryRange` whose `CharacterRun`s carry
        // different values for this path). Render an em-dash so the
        // user sees "mixed" rather than a confusing default.
        <span className="text-xs text-muted-foreground" data-mixed>
          —
        </span>
      ) : (
        <ValueEditor value={entry.value} onCommit={onCommit} />
      )}
    </div>
  );
}

function ValueEditor(props: { value: Value; onCommit: (v: Value) => void }) {
  const { value, onCommit } = props;
  const strings = useStrings();
  switch (value.type) {
    case "bounds":
      return (
        <BoundsInput
          valuePt={value.value as [number, number, number, number]}
          onChangePt={(next) =>
            onCommit({ type: "bounds", value: next } as Value)
          }
        />
      );
    case "colorRef":
      return (
        <ColorPicker
          value={value.value}
          onCommit={(next) =>
            onCommit({ type: "colorRef", value: next } as Value)
          }
        />
      );
    case "length":
      return (
        <LengthInput
          valuePt={value.value ?? 0}
          onChangePt={(next) =>
            onCommit({ type: "length", value: next } as Value)
          }
        />
      );
    case "transform":
      return <TransformEditor value={value} onCommit={onCommit} />;
    default:
      return (
        <span className="text-xs text-muted-foreground">
          ({strings.t(M.unsupported, { type: value.type })})
        </span>
      );
  }
}

function TransformEditor(props: {
  value: Extract<Value, { type: "transform" }>;
  onCommit: (v: Value) => void;
}) {
  const m = props.value.value ?? [1, 0, 0, 1, 0, 0];
  const labels = ["a", "b", "c", "d", "tx", "ty"];
  return (
    <div className="grid grid-cols-3 gap-1" data-transform-editor>
      {m.map((cell, idx) => (
        <NumberInput
          key={idx}
          value={cell}
          label={labels[idx]}
          onChange={() => {
            /* live updates ignored; commit on Enter/blur */
          }}
          onCommit={(next) => {
            const out = [...m] as [
              number,
              number,
              number,
              number,
              number,
              number,
            ];
            out[idx] = next;
            props.onCommit({ type: "transform", value: out } as Value);
          }}
        />
      ))}
    </div>
  );
}

function labelForPath(strings: Strings, path: PropertyPath): string {
  switch (path) {
    case "frameBounds":
      return strings.t(M.bounds);
    case "frameTransform":
      return strings.t(M.transform);
    case "frameFillColor":
      return strings.t(M.fill);
    case "frameStrokeColor":
      return strings.t(M.stroke);
    case "frameStrokeWeight":
      return strings.t(M.weight);
    case "frameOpacity":
      return strings.t(M.opacity);
    case "frameFillRule":
      return strings.t(M.fillRule);
    default:
      return path;
  }
}

async function commit(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  target: ElementId,
  path: PropertyPath,
  value: Value,
) {
  try {
    await client.mutate({
      op: "setElementProperty",
      args: { elementId: target, path, value },
    });
  } catch (err) {
    // Worker rejected (e.g. unsupported (NodeId, PropertyPath)).
    // Future polish: surface the error inline.
    // eslint-disable-next-line no-console
    console.warn("inspector commit failed:", err);
  }
}
