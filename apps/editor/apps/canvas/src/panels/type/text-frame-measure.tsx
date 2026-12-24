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

// Text frame columns and insets as one measure (the Direct Layout brief's
// 17.16): every value is checked against the width the frame has left
// before it is written. Columns, gutter and the four insets share one
// budget — the frame's width (height, for top and bottom) less what the
// others take — so each field's maximum is the value that still leaves
// every column a usable width. An entry past it is refused by the field
// (it keeps the entry, says the maximum, keeps the focus), nothing is
// written, and the frame keeps its last valid layout.
//
//   · One column: the gutter stays visible and inactive, with its reason.
//   · On a facing spread the side insets are named by the spine: Inside
//     is the left inset on a recto and the right one on a verso (the
//     page's binding edge); the miniature labels the physical edges.
//   · Link all sides writes the same inset on every side in one write.
//   · Several frames: each frame's own values bound the entry, and an
//     inset written to one side keeps each frame's other sides.

import { useState } from "react";

import {
  TogglePill,
  fieldValueOf,
  readStateOf,
  useCollection,
  useObjectProperty,
  useSelection,
  type ObjectProperty,
} from "@paged-media/shell";
import { NumericField } from "@paged-media/ui";
import type { ElementGeometryItem, PageSummary } from "@paged-media/client";
import { defineMessages, useStrings, formatFixed } from "@paged-media/strings";

const M = defineMessages("app.textFrameMeasure", {
  columns: "Columns",
  columnCount: "Number of columns",
  gutter: "Gutter",
  gutterInactive: "A gutter sits between columns: this frame has one column.",
  insets: "Insets",
  linkSides: "Link all sides",
  top: "Top",
  bottom: "Bottom",
  left: "Left",
  right: "Right",
  inside: "Inside",
  outside: "Outside",
  columnWidth: "Each column {width} pt wide",
  columnWidthMixed: "The frames' columns differ in width",
  noRoom: "These insets and columns leave no usable width.",
  limits:
    "A value that would leave a column narrower than {min} pt is refused; the frame keeps its layout.",
});

/** The narrowest usable column, in points: an entry that leaves less is
 *  refused. */
export const MIN_COLUMN_PT = 1;

type Side = 0 | 1 | 2 | 3; // top, left, bottom, right (frameInsetSpacing)

/** One selected text frame's measure, as the fields read it. */
export interface FrameMeasureFacts {
  width: number;
  height: number;
  columns: number;
  gutter: number;
  insets: [number, number, number, number];
}

/** The width of one column, in points. */
export function columnWidth(f: FrameMeasureFacts): number {
  const usable =
    f.width - f.insets[1] - f.insets[3] - (f.columns - 1) * f.gutter;
  return usable / Math.max(1, f.columns);
}

/** The largest value of each field that still leaves every column at
 *  least MIN_COLUMN_PT wide (and the frame some height), for one frame. */
export function measureLimits(f: FrameMeasureFacts) {
  const [t, l, b, r] = f.insets;
  const min = MIN_COLUMN_PT;
  const side = f.width - (f.columns - 1) * f.gutter - f.columns * min;
  return {
    columns: Math.max(
      1,
      Math.floor((f.width - l - r + f.gutter) / (min + f.gutter)),
    ),
    gutter:
      f.columns > 1 ? (f.width - l - r - f.columns * min) / (f.columns - 1) : 0,
    insets: [f.height - b - min, side - r, f.height - t - min, side - l] as [
      number,
      number,
      number,
      number,
    ],
    linked: Math.min(side / 2, (f.height - min) / 2),
  };
}

const numberOf = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

const insetsOf = (v: unknown): [number, number, number, number] | null =>
  Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === "number")
    ? (v as [number, number, number, number])
    : null;

/** A value as shown: an unset one (null) is the schema row's default
 *  (one column, the default gutter), as the property fields show it. */
function shownOf(field: ObjectProperty, value: unknown): unknown {
  return value === null && field.row?.default != null
    ? field.row.default
    : value;
}

/** Each target's own value of a field, by address. */
function valuesOf(field: ObjectProperty): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const t of field.targets)
    if (t.value.kind === "value")
      out.set(t.address, shownOf(field, t.value.value));
  return out;
}

const sameElement = (
  g: ElementGeometryItem,
  id: { kind: string; id: unknown },
) => g.id.kind === id.kind && JSON.stringify(g.id.id) === JSON.stringify(id.id);

/** A field's root, as the panel tests and the inspector search find a
 *  schema-driven one. */
function FieldRoot(props: {
  path: string;
  field: ObjectProperty;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div
      data-property-field={props.path}
      data-binding-state={readStateOf(props.field.state)}
      className="flex flex-col gap-1"
    >
      <span className="pg-label">{props.label}</span>
      {props.children}
    </div>
  );
}

export function FrameMeasure() {
  const strings = useStrings();
  const { elementGeometry } = useSelection();
  const columns = useObjectProperty({ path: "textFrameColumnCount" });
  const gutter = useObjectProperty({ path: "textFrameColumnGutter" });
  const insets = useObjectProperty({ path: "frameInsetSpacing" });
  const facing = useObjectProperty({ path: "facingPages", targets: ["doc"] });
  const pages = useCollection<PageSummary>("pages");
  const [linked, setLinked] = useState(false);

  // Each selected frame's measure: its width and height from its
  // geometry, its own columns, gutter and insets.
  const colsAt = valuesOf(columns);
  const gutterAt = valuesOf(gutter);
  const insetsAt = valuesOf(insets);
  const frames: FrameMeasureFacts[] = [];
  let pageId: string | null = null;
  for (const address of insets.addresses) {
    const id = insets.elementOf(address);
    const g = id ? elementGeometry.find((e) => sameElement(e, id)) : undefined;
    const ins = insetsOf(insetsAt.get(address));
    const cols = numberOf(colsAt.get(address));
    const gut = numberOf(gutterAt.get(address));
    if (!g || !ins || cols === null || gut === null) continue;
    if (pageId === null)
      pageId = (g.pageId as string | null | undefined) ?? null;
    frames.push({
      width: g.bounds[3] - g.bounds[1],
      height: g.bounds[2] - g.bounds[0],
      columns: Math.max(1, Math.round(cols)),
      gutter: gut,
      insets: ins,
    });
  }
  const limits = frames.map(measureLimits);
  const least = (pick: (l: ReturnType<typeof measureLimits>) => number) =>
    limits.length ? Math.max(0, Math.min(...limits.map(pick))) : undefined;

  // Inside and outside on a facing spread, by the page's binding edge.
  const isFacing = fieldValueOf(facing.state) === true;
  const page = pageId ? pages?.find((p) => p.selfId === pageId) : undefined;
  const spineLeft = (page?.bindingEdge ?? "left") === "left";
  const sideWord = (side: 1 | 3): string => {
    if (!isFacing) return strings.t(side === 1 ? M.left : M.right);
    const inside = side === 1 ? spineLeft : !spineLeft;
    return strings.t(inside ? M.inside : M.outside);
  };

  const colState = columns.state;
  const colValue = numberOf(shownOf(columns, fieldValueOf(colState)));
  const oneColumn = frames.length > 0 && frames.every((f) => f.columns === 1);
  const insetShown = insetsOf(fieldValueOf(insets.state));

  /** Write one side; linked: all four. Several frames keep their other
   *  sides (one batch, one undo step). */
  const writeSide = (side: Side, value: number) => {
    if (linked) {
      void insets.commit?.([value, value, value, value]);
      return;
    }
    if (insets.addresses.length > 1 && insets.commitEach) {
      void insets.commitEach((current) => {
        const was = insetsOf(current);
        if (!was) return undefined;
        const next = [...was] as [number, number, number, number];
        next[side] = value;
        return next;
      });
      return;
    }
    if (!insetShown) return;
    const next = [...insetShown] as [number, number, number, number];
    next[side] = value;
    void insets.commit?.(next);
  };

  const widths = frames.map(columnWidth);
  const widthText =
    widths.length === 0
      ? null
      : widths.every((w) => Math.abs(w - widths[0]) < 0.01)
        ? widths[0] >= MIN_COLUMN_PT
          ? strings.t(M.columnWidth, {
              width: formatFixed(widths[0], 1, strings.locale),
            })
          : strings.t(M.noRoom)
        : strings.t(M.columnWidthMixed);

  const insetField = (side: Side, label: string, edge: string) => (
    <FieldRoot path={`frameInsetSpacing.${edge}`} field={insets} label={label}>
      <NumericField
        length
        value={insetShown ? insetShown[side] : null}
        mixed={insets.state.state === "mixed"}
        min={0}
        max={linked ? least((l) => l.linked) : least((l) => l.insets[side])}
        disabled={insets.commit == null}
        aria-label={label}
        inputAttributes={{ "data-bounds-edge": edge }}
        onCommit={(v) => writeSide(side, v)}
      />
    </FieldRoot>
  );

  return (
    <div className="flex flex-col gap-2" data-frame-measure="">
      <div className="pg-label">{strings.t(M.columns)}</div>
      <div className="grid grid-cols-2 gap-2">
        <div
          data-property-field="textFrameColumnCount"
          data-binding-state={readStateOf(colState)}
        >
          <NumericField
            value={colValue}
            mixed={colState.state === "mixed"}
            min={1}
            max={least((l) => l.columns)}
            step={1}
            precision={0}
            icon="ui-cols-2"
            disabled={columns.commit == null}
            aria-label={strings.t(M.columnCount)}
            onCommit={(v) => void columns.commit?.(Math.round(v))}
          />
        </div>
        <div
          data-property-field="textFrameColumnGutter"
          data-binding-state={readStateOf(gutter.state)}
          data-gutter-inactive={oneColumn ? "" : undefined}
          title={oneColumn ? strings.t(M.gutterInactive) : undefined}
        >
          <NumericField
            length
            value={numberOf(shownOf(gutter, fieldValueOf(gutter.state)))}
            mixed={gutter.state.state === "mixed"}
            min={0}
            max={oneColumn ? undefined : least((l) => l.gutter)}
            prefix={strings.t(M.gutter)}
            disabled={gutter.commit == null || oneColumn}
            aria-label={strings.t(M.gutter)}
            onCommit={(v) => void gutter.commit?.(v)}
          />
        </div>
      </div>
      {oneColumn ? (
        <div
          className="text-[11px] text-muted-foreground"
          data-gutter-reason=""
        >
          {strings.t(M.gutterInactive)}
        </div>
      ) : null}
      <div className="pg-label mt-1">{strings.t(M.insets)}</div>
      <div className="flex items-center gap-2" data-inset-link="">
        <TogglePill
          checked={linked}
          disabled={insets.commit == null}
          label={strings.t(M.linkSides)}
          onToggle={setLinked}
        />
        <span className="text-xs">{strings.t(M.linkSides)}</span>
      </div>
      <FrameMiniature
        frame={frames[0] ?? null}
        left={sideWord(1)}
        right={sideWord(3)}
      />
      <div
        data-property-field="frameInsetSpacing"
        data-binding-state={readStateOf(insets.state)}
        className="grid grid-cols-2 gap-2"
      >
        {insetField(0, strings.t(M.top), "top")}
        {insetField(2, strings.t(M.bottom), "bottom")}
        {insetField(1, sideWord(1), "left")}
        {insetField(3, sideWord(3), "right")}
      </div>
      {widthText ? (
        <div
          className="text-[11px] text-muted-foreground"
          data-measure-column-width={widths[0]?.toFixed(2)}
        >
          {widthText}
        </div>
      ) : null}
      <div className="text-[10.5px] italic text-muted-foreground">
        {strings.t(M.limits, { min: MIN_COLUMN_PT })}
      </div>
    </div>
  );
}

/** The frame in miniature: its insets and columns to scale, the side
 *  edges named as the fields name them. */
function FrameMiniature(props: {
  frame: FrameMeasureFacts | null;
  left: string;
  right: string;
}) {
  const f = props.frame;
  if (!f || f.width <= 0 || f.height <= 0) return null;
  const W = 120;
  const k = W / f.width;
  const H = Math.max(24, Math.min(90, f.height * k));
  const ky = H / f.height;
  const [t, l, b, r] = f.insets;
  const innerW = Math.max(0, (f.width - l - r) * k);
  const col = Math.max(0, columnWidth(f) * k);
  const gut = f.gutter * k;
  return (
    <svg
      width={W + 70}
      height={H + 4}
      data-frame-miniature=""
      aria-hidden="true"
      style={{ overflow: "visible" }}
    >
      <g transform="translate(35, 2)">
        <rect
          width={W}
          height={H}
          fill="none"
          stroke="var(--pg-border)"
          strokeWidth={1}
        />
        {Array.from({ length: f.columns }, (_, i) => (
          <rect
            key={i}
            x={l * k + i * (col + gut)}
            y={t * ky}
            width={col}
            height={Math.max(0, H - (t + b) * ky)}
            fill="var(--pg-primary-soft)"
            stroke={innerW > 0 ? "var(--pg-primary)" : "var(--status-error)"}
            strokeWidth={1}
          />
        ))}
        <text
          x={-4}
          y={H / 2}
          fontSize={9}
          textAnchor="end"
          fill="var(--pg-muted-fg)"
        >
          {props.left}
        </text>
        <text x={W + 4} y={H / 2} fontSize={9} fill="var(--pg-muted-fg)">
          {props.right}
        </text>
      </g>
    </svg>
  );
}
