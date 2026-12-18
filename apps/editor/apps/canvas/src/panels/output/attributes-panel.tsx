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

// Direct Layout 22.03 (ADR 1248): the output exceptions and the path
// semantics are one component each (output-section.tsx), shared with the
// Properties inspector's Output and Paths sections; this panel shows them
// first, then the item's own Visible / Locked under Layer, then labels.
//
// SDK Phase 5 / gallery pixel-parity — Attributes panel, composed
// to the deep1 card (gallery-deep1.jsx `Attributes`):
//
//   Visible / Locked       check rows            LIVE  (W2.5)
//   Nonprinting            check row             LIVE
//   ── OVERPRINT kicker ──
//   Overprint fill/stroke  check rows            LIVE  (W2.3)
//   Gap color               label-left swatch    seam
//   ── PATH kicker ──
//   Fill rule              two-segment toggle    LIVE  (engine ADR 1006)
//   Reverse path direction button                paged.draw's command
//
// The LIVE pills bind `selectionProperty:frame{Nonprinting,
// OverprintFill,OverprintStroke}` + the element-level
// `element{Visible,Locked}` (W2.5, 2026-06-07). Kind coverage:
// element visible/locked are on every CommonAttrs-bearing page-item
// kind; nonprinting + overprint as before. On a kind without the
// PropertyEntry the binding reads null → the pill shows the mixed
// (em-dash) sentinel, disabled.
//
// FILL RULE (Illustrator's Attributes ▸ Use Non-Zero / Even-Odd Fill
// Rule) binds `frameFillRule`, a native engine property on every frame
// kind with an outline (Text frame, Rectangle, Oval, Polygon, Graphic
// line). It is a property, not a command: the toggle is one
// `host.objects` write (one batch over a multi-selection = one undo
// step), read back through the same field. A group has no outline of
// its own, so a selection holding one reads mixed.
//
// REVERSE PATH DIRECTION sits beside it because, under non-zero, the
// direction of each contour is what makes a hole. The engine has no
// reversal op; the reversal is paged.draw's command (vector-geometry's
// `reverseContour`, written through `framePath`), so the button invokes
// that command by id and is disabled when no bundle registered it (an
// editor without draw) or nothing is selected.

import { useMemo, useState } from "react";

import {
  ObjectFieldFrame,
  PropertyField,
  TogglePill,
  useObjectBinding,
  useObjectField,
  useObjectModel,
  useSelection,
} from "@paged-media/shell";
import type { Value } from "@paged-media/client";

import { useAddressOfElement } from "../../document/object-model";
import { refusalText, status } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { OutputSection, PathsSection, unwrapBool } from "./output-section";

export { REVERSE_PATH_COMMAND_ID } from "./output-section";

const M = defineMessages("app.attributesPanel", {
  visible: "Visible",
  locked: "Locked",
  gapColor: "Gap color",
  labels: "Labels",
  noLabels: "No labels on this object.",
  onlyPagedLabels: "Only x-paged: labels are written here",
  addLabel: "Add label",
  path: "Path",
  layer: "Layer",
});

// ADR 323 — every pill is an object-model field: reads/writes through
// `host.objects` (one batch over a multi-selection = one undo step),
// each row an `ObjectFieldFrame` ("Bind to data…" + badges).
const BINDINGS = {
  visible: { scope: "element" as const, path: "elementVisible" },
  locked: { scope: "element" as const, path: "elementLocked" },
};

/** The item's own Visible / Locked, under Layer (where the brief's layer
 *  row puts them). */
function ItemStateRow({
  binding,
  row,
  label,
}: {
  binding: { scope: "element"; path: string };
  row: string;
  label: string;
}) {
  const field = useObjectBinding(binding);
  const on = unwrapBool(field.value);
  return (
    <ObjectFieldFrame field={field}>
      <label
        className="flex items-center justify-between py-[6px]"
        data-check-row={row}
      >
        <span className="text-xs" style={{ color: "var(--pg-fg)" }}>
          {label}
        </span>
        <TogglePill
          checked={on === true}
          mixed={on === null}
          disabled={field.onCommit == null}
          onToggle={(next) => {
            field.onCommit?.({ type: "bool", value: next } as Value);
          }}
        />
      </label>
    </ObjectFieldFrame>
  );
}

export function AttributesPanel() {
  const strings = useStrings();
  return (
    <div className="p-3 flex flex-col" data-attributes-panel="ready">
      {/* Direct Layout 22.03 — the output exceptions first: the same
          Output section the Properties inspector shows. */}
      <OutputSection layer={false} />
      {/* Gap color is live (PN-258): the engine reads and writes
          frameStrokeGapColor, as the Stroke panel does. */}
      <div className="mt-1">
        <PropertyField
          path="frameStrokeGapColor"
          label={strings.t(M.gapColor)}
          scope="element"
        />
      </div>
      <div
        className="-mx-3 mt-2 border-t border-input px-3 pt-2"
        data-section="Path"
      >
        <div className="pg-label mb-1">{strings.t(M.path)}</div>
        <PathsSection />
      </div>
      <div
        className="-mx-3 mt-2 border-t border-input px-3 pt-2"
        data-section="Layer"
      >
        <div className="pg-label mb-1">{strings.t(M.layer)}</div>
        {/* W2.5 — element-level Visible / Locked. Default visible=true,
            so the unset state shows checked; mixed selections read null
            → the em-dash sentinel. */}
        <ItemStateRow
          binding={BINDINGS.visible}
          row="Visible"
          label={strings.t(M.visible)}
        />
        <ItemStateRow
          binding={BINDINGS.locked}
          row="Locked"
          label={strings.t(M.locked)}
        />
      </div>
      <LabelsSection />
    </div>
  );
}

/** A new label starts as an empty envelope (plugin-sdk's label shape). */
const EMPTY_ENVELOPE = '{"v":1,"data":{}}';
const LABEL_NS = "x-paged:";

/**
 * ADR 323 §4 — the element's script labels (`labels[key]`, IDML
 * `Properties/Label` KeyValuePairs). Every label is READ (the `labels`
 * map); only the `x-paged:` namespace is WRITTEN — core refuses any
 * other key, so a foreign label (InDesign's own, another tool's) stays
 * read-only here rather than offering a write that cannot land. Each
 * value is a PropertyField on `labels[<key>]` (one write = one undo
 * step, "Bind to data…").
 */
function LabelsSection() {
  const addressOfElement = useAddressOfElement();
  const strings = useStrings();
  const { elementSelection } = useSelection();
  const model = useObjectModel();
  const first = elementSelection.length === 1 ? elementSelection[0] : null;
  // eslint-disable-next-line no-restricted-syntax -- handed to a component that may compare it (ADR 229)
  const address = useMemo(
    () => (first ? addressOfElement(first) : null),
    [addressOfElement, first],
  );
  const targets = address ? [address] : [];
  const map = useObjectField({
    path: "labels",
    targets,
    schemaKind: address ?? "frame",
  });
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (!address) return null;
  const labels =
    map.state.state === "value" &&
    map.state.value &&
    typeof map.state.value === "object"
      ? Object.keys(map.state.value as Record<string, unknown>).sort()
      : [];
  const add = async () => {
    const key = draft.startsWith(LABEL_NS) ? draft : `${LABEL_NS}${draft}`;
    if (!model || draft.trim() === "") return;
    const r = await model.objects.set(
      address,
      `labels[${key}]`,
      EMPTY_ENVELOPE,
      { label: "labels" },
    );
    setError(r.applied ? null : refusalText(r));
    if (r.applied) setDraft("");
  };
  return (
    <div
      className="-mx-3 mt-2 border-t border-input px-3 pt-2"
      data-section="Labels"
      data-labels-target={address}
    >
      <div className="pg-label mb-1">{strings.t(M.labels)}</div>
      {labels.length === 0 ? (
        <div
          className="pb-1 text-xs"
          style={{ color: "var(--pg-muted-fg)" }}
          data-labels-empty=""
        >
          {strings.t(M.noLabels)}
        </div>
      ) : (
        <div className="flex flex-col gap-1.5 pb-1" data-labels-list="">
          {labels.map((key) =>
            key.startsWith(LABEL_NS) ? (
              <PropertyField
                key={key}
                path={`labels[${key}]`}
                label={key.slice(LABEL_NS.length)}
                labelPosition="stack"
                targets={targets}
                schemaKind={address}
              />
            ) : (
              <div
                key={key}
                className="text-xs"
                data-label-readonly={key}
                title={strings.t(M.onlyPagedLabels)}
              >
                <span className="font-mono">{key}</span>
              </div>
            ),
          )}
        </div>
      )}
      <div className="flex items-center gap-[5px] pb-1">
        <input
          data-label-new-key=""
          placeholder="x-paged:plugin.id"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="h-[26px] flex-1 rounded-[6px] border border-input bg-background px-2 font-mono text-[11px]"
        />
        <button
          type="button"
          data-label-add=""
          disabled={draft.trim() === ""}
          onClick={() => void add()}
          className="h-[26px] rounded-[6px] border border-input px-2 text-[11px]"
        >
          {strings.t(M.addLabel)}
        </button>
      </div>
      {error && (
        <div
          data-label-error=""
          className="text-[10.5px]"
          style={{ color: status.error }}
        >
          {error}
        </div>
      )}
    </div>
  );
}
