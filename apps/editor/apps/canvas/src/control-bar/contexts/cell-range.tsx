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

// The control bar for table cells selected as cells (CB-2a, study 09.22;
// the `paged.layout.cellRange` context): which cells ("B3–D4 · 6 cells"),
// their cell style, their fill, their borders (which edges and their
// weight, the edges previewed on the page before anything is written),
// their vertical alignment, and Merge, which names the order the
// contents join in before it merges more than one populated cell. Every
// edit is one batch over the range's cells: one undo step. The cells are
// the shell's table selection, a range from its anchor to its focus
// (Shift-click, Shift+arrows in the canvas).

import { useState, useSyncExternalStore } from "react";

import type { CellStyleSummary, Mutation } from "@paged-media/client";
import {
  cellRangeOf,
  cellsOf,
  createValueStore,
  mutateReported,
  scoped,
  tableCellElementId,
  useCanvasClient,
  useCollection,
  useEditorScope,
  useEscapeHandler,
  useObjectModel,
  useObjectProperty,
  useOptionalTableSelection,
  type CellAt,
  type CellEdge,
  type CellRange,
  type ControlContribution,
  type ControlGroupContribution,
  type TableCellSelection,
} from "@paged-media/shell";
import { BAR_CONTEXT } from "@paged-media/shell/control-bar-ui";
import { t, useStrings } from "@paged-media/strings";

import { useAddressOfElement } from "../../document/object-model";
import {
  mergeMutation,
  type KeepContents,
} from "../../panels/tables/table-merge";
import { cleanStyleName, NumField } from "../fields";
import {
  BarButton,
  BarChoice,
  BarReadout,
  PaintControl,
  popoverStyle,
} from "./kit";
import { OB } from "./messages";
import { useDocumentRead } from "./reads";
import { barContribution, type BarContribution } from "./types";

const CELLS = [BAR_CONTEXT.cellRange] as const;

/** A column's letters, counted from A (0 → A, 25 → Z, 26 → AA). */
export function columnName(col: number): string {
  let n = col + 1;
  let out = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    out = String.fromCharCode(65 + m) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** A cell's name, "B3". */
export const cellName = (c: CellAt): string =>
  `${columnName(c.col)}${c.row + 1}`;

/** A range's name, "B3–D4", or the one cell's. */
export function rangeName(r: CellRange): string {
  const first = cellName({ row: r.top, col: r.left });
  return r.bottom === r.top && r.right === r.left
    ? first
    : `${first}–${cellName({ row: r.bottom, col: r.right })}`;
}

/** Which edges a border control changes. */
export type BorderSet =
  "all" | "outside" | "inside" | "top" | "bottom" | "left" | "right";

/** The cell edges `set` names over `range` (pure). Inside rules are the
 *  edges between the range's cells; outside, its rim. */
export function edgesOf(range: CellRange, set: BorderSet): CellEdge[] {
  const out: CellEdge[] = [];
  for (const { row, col } of cellsOf(range)) {
    const rim = {
      Top: row === range.top,
      Bottom: row === range.bottom,
      Left: col === range.left,
      Right: col === range.right,
    };
    for (const side of ["Top", "Bottom", "Left", "Right"] as const) {
      const take =
        set === "all" ||
        (set === "outside" && rim[side]) ||
        (set === "inside" && !rim[side]) ||
        (set.toLowerCase() === side.toLowerCase() && rim[side]);
      if (take) out.push({ row, col, side });
    }
  }
  return out;
}

/** The border set the Borders and Weight controls share, per editor. */
const BORDERS = scoped("cellRangeBorders", () =>
  createValueStore<BorderSet>("all"),
);

function useBorderSet(): [BorderSet, (next: BorderSet) => void] {
  const store = useEditorScope().get(BORDERS);
  const value = useSyncExternalStore(store.subscribe, store.get, store.get);
  return [value, store.set];
}

/** The selected cells: the selection, its range, its cells and their
 *  object-model addresses. Null without a cell selection. */
function useCells(): {
  cell: TableCellSelection;
  range: CellRange;
  cells: CellAt[];
  addresses: string[];
  addressOf: (c: CellAt) => string;
} | null {
  const tables = useOptionalTableSelection();
  const addressOfElement = useAddressOfElement();
  const cell = tables?.cell ?? null;
  if (!cell) return null;
  const range = cellRangeOf(cell);
  const cells = cellsOf(range);
  const addressOf = (c: CellAt) =>
    addressOfElement(tableCellElementId({ ...cell, ...c }));
  return { cell, range, cells, addresses: cells.map(addressOf), addressOf };
}

const NO_ADDRESSES: readonly string[] = [];

function CellRangeName() {
  const strings = useStrings();
  const at = useCells();
  if (!at) return null;
  return (
    <BarReadout testId="cell-range" title={strings.t(OB.cellsTitle)}>
      {strings.t(OB.cellsValue, {
        name: rangeName(at.range),
        count: at.cells.length,
      })}
    </BarReadout>
  );
}

function CellStyle() {
  const strings = useStrings();
  const at = useCells();
  const styles = useCollection<CellStyleSummary>("cellStyles") ?? [];
  const field = useObjectProperty({
    path: "appliedCellStyle",
    targets: at?.addresses ?? NO_ADDRESSES,
    schemaKind: "cell",
  });
  if (!at) return null;
  const s = field.state;
  const id =
    s.state === "value" && typeof s.value === "string" ? s.value : null;
  const name =
    s.state === "mixed"
      ? strings.t(OB.mixed)
      : id
        ? cleanStyleName(styles.find((x) => x.selfId === id)?.name ?? id)
        : "—";
  return (
    <BarReadout testId="cell-style" title={strings.t(OB.cellStyleTitle)}>
      {name}
    </BarReadout>
  );
}

function CellFill() {
  const strings = useStrings();
  const at = useCells();
  const field = useObjectProperty({
    path: "cellFillColor",
    targets: at?.addresses ?? NO_ADDRESSES,
    schemaKind: "cell",
  });
  if (!at) return null;
  return (
    <PaintControl
      field={field}
      testId="cell-fill"
      label={strings.t(OB.cellFill)}
    />
  );
}

/** The chosen edges' weights and colours, read again on every change. */
function useEdgeReads(
  at: ReturnType<typeof useCells>,
  edges: readonly CellEdge[],
) {
  const model = useObjectModel();
  const key = at
    ? JSON.stringify([at.cell.storyId, at.cell.tableId, edges])
    : "";
  return useDocumentRead(key, async () => {
    if (!model || !at) return [];
    return Promise.all(
      edges.map(async (e) => {
        const address = at.addressOf(e);
        const [w, c] = await Promise.all([
          model.objects
            .get(address, `cell${e.side}EdgeStrokeWeight`)
            .catch(() => null),
          model.objects
            .get(address, `cell${e.side}EdgeStrokeColor`)
            .catch(() => null),
        ]);
        return {
          edge: e,
          weight:
            w?.kind === "value" && typeof w.value === "number" ? w.value : null,
          color:
            c?.kind === "value" && typeof c.value === "string" ? c.value : null,
        };
      }),
    );
  });
}

/** Preview the edges while the pointer or the focus is on a border
 *  control: the overlay draws them before anything is written. */
function usePreview(edges: readonly CellEdge[]) {
  const tables = useOptionalTableSelection();
  return {
    onPointerEnter: () => tables?.previewEdges(edges),
    onPointerLeave: () => tables?.previewEdges(null),
    onFocus: () => tables?.previewEdges(edges),
    onBlur: () => tables?.previewEdges(null),
  };
}

function CellBorders() {
  const strings = useStrings();
  const at = useCells();
  const [set, setSet] = useBorderSet();
  const tables = useOptionalTableSelection();
  const edges = at ? edgesOf(at.range, set) : [];
  const preview = usePreview(edges);
  if (!at) return null;
  const options: ReadonlyArray<readonly [BorderSet, string]> = [
    ["all", strings.t(OB.bordersAll)],
    ["outside", strings.t(OB.bordersOutside)],
    ["inside", strings.t(OB.bordersInside)],
    ["top", strings.t(OB.bordersTop)],
    ["bottom", strings.t(OB.bordersBottom)],
    ["left", strings.t(OB.bordersLeft)],
    ["right", strings.t(OB.bordersRight)],
  ];
  return (
    <span
      data-cell-borders={set}
      data-edge-count={edges.length}
      style={{ display: "inline-flex" }}
      {...preview}
    >
      <BarChoice
        testId="cell-borders"
        label={strings.t(OB.cellBordersTitle)}
        value={set}
        options={options}
        onChange={(next) => {
          setSet(next);
          // The new set's edges, at once: the choice IS the preview.
          if (at) tables?.previewEdges(edgesOf(at.range, next));
        }}
      />
    </span>
  );
}

function CellWeight() {
  const strings = useStrings();
  const at = useCells();
  const model = useObjectModel();
  const [set] = useBorderSet();
  const edges = at ? edgesOf(at.range, set) : [];
  const preview = usePreview(edges);
  const reads = useEdgeReads(at, edges);
  if (!at) return null;
  const weights = (reads ?? []).map((r) => r.weight);
  const known = weights.filter((w): w is number => w !== null);
  const value: number | "mixed" | null =
    known.length === 0
      ? null
      : known.every((w) => Math.abs(w - known[0]!) < 1e-6) &&
          known.length === weights.length
        ? known[0]!
        : "mixed";
  // Writable once the chosen edges' colours are read: a rule with none
  // gets one with its weight.
  const commit =
    model && edges.length > 0 && reads
      ? (weight: number) => {
          // One batch over every chosen edge: the weight, and a colour
          // where the edge has none, so the rule shows (one undo step).
          const ops = edges.flatMap((e, i) => {
            const address = at.addressOf(e);
            const color = reads[i]?.color ?? null;
            return [
              {
                op: "set" as const,
                address,
                path: `cell${e.side}EdgeStrokeWeight`,
                value: weight,
              },
              ...(color === null || color === "Swatch/None"
                ? [
                    {
                      op: "set" as const,
                      address,
                      path: `cell${e.side}EdgeStrokeColor`,
                      value: "Color/Black",
                    },
                  ]
                : []),
            ];
          });
          void model.objects.batch(ops, { label: "cellEdgeStrokeWeight" });
        }
      : null;
  return (
    <span style={{ display: "inline-flex" }} {...preview}>
      <NumField
        bareLabel
        label={strings.t(OB.cellWeight)}
        title={strings.t(OB.cellWeightTitle)}
        value={value}
        unit="pt"
        digits={2}
        min={0}
        max={800}
        placeholder="—"
        onCommit={commit}
        testId="cell-weight"
      />
    </span>
  );
}

const VERTICAL = [
  ["TopAlign", OB.cellTop],
  ["CenterAlign", OB.cellCenter],
  ["BottomAlign", OB.cellBottom],
] as const;

function CellVertical() {
  const strings = useStrings();
  const at = useCells();
  const field = useObjectProperty({
    path: "cellVerticalJustification",
    targets: at?.addresses ?? NO_ADDRESSES,
    schemaKind: "cell",
  });
  if (!at) return null;
  const s = field.state;
  const now = s.state === "value" ? s.value : null;
  const commit = field.commit;
  return (
    <span
      role="group"
      aria-label={strings.t(OB.cellVertical)}
      data-cell-vertical={s.state === "mixed" ? "mixed" : String(now ?? "")}
      style={{ display: "inline-flex", gap: 2 }}
    >
      {VERTICAL.map(([value, label]) => (
        <BarButton
          key={value}
          testId={`cell-vertical-${value}`}
          title={strings.t(label)}
          pressed={now === value}
          disabled={!commit}
          onClick={() => void commit?.(value)}
        >
          {strings.t(label)}
        </BarButton>
      ))}
    </span>
  );
}

/** The merge's content order, said before it runs: the populated cells,
 *  in reading order. */
function MergeDisclosure({
  order,
  onMerge,
  onCancel,
}: {
  order: readonly string[];
  onMerge: (keep: KeepContents) => void;
  onCancel: () => void;
}) {
  const strings = useStrings();
  useEscapeHandler({
    id: "paged.objectBar.cellMerge",
    tier: "menu",
    isActive: () => true,
    resolve: onCancel,
  });
  return (
    <div
      role="dialog"
      aria-label={strings.t(OB.cellMergeTitle)}
      data-merge-disclosure=""
      style={popoverStyle}
    >
      <div data-merge-order={order.join(",")}>
        {strings.t(OB.cellMergeOrder, { order: order.join(" › ") })}
      </div>
      <div style={{ display: "flex", gap: 4, marginTop: 6 }}>
        <BarButton testId="merge-keep-both" onClick={() => onMerge("both")}>
          {strings.t(OB.cellMergeBoth)}
        </BarButton>
        <BarButton testId="merge-keep-first" onClick={() => onMerge("first")}>
          {strings.t(OB.cellMergeFirst)}
        </BarButton>
        <BarButton testId="merge-cancel" onClick={onCancel}>
          {strings.t(OB.cancel)}
        </BarButton>
      </div>
    </div>
  );
}

function CellMerge() {
  const strings = useStrings();
  const at = useCells();
  const client = useCanvasClient();
  const model = useObjectModel();
  const tables = useOptionalTableSelection();
  const [order, setOrder] = useState<string[] | null>(null);
  if (!at) return null;
  const { cell, range, cells } = at;
  const rows = range.bottom - range.top + 1;
  const columns = range.right - range.left + 1;
  const textOf = async (row: number, col: number): Promise<string | null> => {
    if (!model) return null;
    const read = await model.objects
      .get(at.addressOf({ row, col }), "text")
      .catch(() => null);
    return read?.kind === "value" && typeof read.value === "string"
      ? read.value
      : null;
  };
  const merge = async (keep: KeepContents) => {
    setOrder(null);
    const first = { ...cell, row: range.top, col: range.left };
    const mutation: Mutation = await mergeMutation(
      first,
      rows,
      columns,
      keep,
      textOf,
    );
    const reply = await mutateReported(client, mutation, {
      action: strings.t(OB.cellMergeAction, { name: rangeName(range) }),
    });
    // The merged cell is the selection now.
    if (reply?.kind === "mutationApplied")
      tables?.selectCell({
        ...first,
        focus: null,
        rangeRects: null,
        cellRect: null,
      });
  };
  const onMerge = async () => {
    // More than one populated cell: say the order the contents join in
    // and let the user choose before anything merges.
    const texts = await Promise.all(cells.map((c) => textOf(c.row, c.col)));
    const populated = cells.filter((_, i) => (texts[i] ?? "") !== "");
    if (populated.length > 1) setOrder(populated.map(cellName));
    else void merge("both");
  };
  return (
    <span style={{ position: "relative", display: "inline-flex" }}>
      <BarButton
        testId="cell-merge"
        title={strings.t(OB.cellMergeTitle)}
        disabled={cells.length < 2}
        onClick={() => void onMerge()}
      >
        {strings.t(OB.cellMergeLabel, { count: cells.length })}
      </BarButton>
      {order ? (
        <MergeDisclosure
          order={order}
          onMerge={(keep) => void merge(keep)}
          onCancel={() => setOrder(null)}
        />
      ) : null}
    </span>
  );
}

export function cellRangeContribution(): BarContribution {
  const { g, c } = barContribution();
  const groups: ControlGroupContribution[] = [
    g("cells", t(OB.cells), CELLS, 10, { collapse: "never", priority: 90 }),
    g("cellFill", t(OB.cellFill), CELLS, 20, { priority: 70 }),
    g("cellBorders", t(OB.cellBorders), CELLS, 30, { priority: 65 }),
    g("cellVertical", t(OB.cellVertical), CELLS, 40, { priority: 50 }),
    g("cellMerge", t(OB.cellMerge), CELLS, 50, {
      priority: 45,
      detail: { panel: "paged.table" },
    }),
  ];
  const controls: ControlContribution[] = [
    c("cellRange", "cells", t(OB.cells), CELLS, {
      type: "readout",
      minWidth: 110,
      render: CellRangeName,
    }),
    c("cellStyle", "cells", t(OB.cellStyle), CELLS, {
      type: "readout",
      minWidth: 80,
      render: CellStyle,
    }),
    c("cellFill", "cellFill", t(OB.cellFill), CELLS, {
      type: "swatch",
      property: "cellFillColor",
      minWidth: 96,
      render: CellFill,
    }),
    c("cellBorders", "cellBorders", t(OB.cellBorders), CELLS, {
      type: "select",
      minWidth: 110,
      render: CellBorders,
    }),
    c("cellWeight", "cellBorders", t(OB.cellWeight), CELLS, {
      type: "number",
      minWidth: 80,
      render: CellWeight,
    }),
    c("cellVertical", "cellVertical", t(OB.cellVertical), CELLS, {
      type: "select",
      property: "cellVerticalJustification",
      minWidth: 150,
      render: CellVertical,
    }),
    c("cellMerge", "cellMerge", t(OB.cellMerge), CELLS, {
      type: "action",
      minWidth: 90,
      aliases: ["merge cells"],
      render: CellMerge,
    }),
  ];
  return { groups, controls };
}
