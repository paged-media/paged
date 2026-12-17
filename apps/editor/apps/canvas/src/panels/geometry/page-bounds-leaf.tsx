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

// `paged.input.pageBounds` — the Object section's geometry row (Properties
// and the Control panel), reading where the selection IS rather than its
// inner `frameBounds` (see `page-position.ts`).
//
// UX audit F-38 / PN-252: it reads as the Transform panel does, X / Y / W
// / H with a reference point, not Top / Left / Bottom / Right. Since editor
// ADR 1252 the reference point is the editor's ONE point
// (`state/reference-point.ts`), shared with the control bar, the Transform
// panel and the Free Transform tool: X / Y read where that point is and
// move the selection (rigidly, one undo step, any selection) so it lands
// there; W / H read the size in the object's own axes and resize about the
// point, turned or mirrored, linked when proportions are linked. They are
// read-only where a write would land somewhere other than the number
// typed: a line, a path, a sheared frame, a group, several objects. Each
// field shares its draft with the bar's field of the same axis.

import type { CatalogEntry, LeafProps } from "@paged-media/catalog";
import { FieldGrid } from "@paged-media/panel-kit";
import {
  SharedReferencePointGrid,
  useFieldDraft,
  useReferencePoint,
  useSelection,
} from "@paged-media/shell";
import { formatLength, LengthInput, useDocumentUnit } from "@paged-media/ui";

import { usePagePosition } from "./page-position";
import { defineMessages, useStrings } from "@paged-media/strings";
import {
  axisValue,
  commitAxis,
  geometryDraftKey,
  LinkControl,
  type GeometryAxis,
} from "../../control-bar/geometry";

const M = defineMessages("app.pageBoundsLeaf", {
  x: "X",
  y: "Y",
  w: "W",
  h: "H",
  xLabel: "x",
  yLabel: "y",
  widthLabel: "width",
  heightLabel: "height",
});

export const PAGED_INPUT_PAGE_BOUNDS = "paged.input.pageBounds";

const AXIS_LABEL: Record<GeometryAxis, string> = {
  x: M.xLabel,
  y: M.yLabel,
  w: M.widthLabel,
  h: M.heightLabel,
};

/** One axis of the row, with the draft it shares with the bar. */
function AxisInput({
  axis,
  position,
}: {
  axis: GeometryAxis;
  position: ReturnType<typeof usePagePosition>;
}) {
  const strings = useStrings();
  const reference = useReferencePoint();
  const { elementSelection } = useSelection();
  const { draft, setText } = useFieldDraft(
    geometryDraftKey(axis, elementSelection),
    "panel",
  );
  const readout = position.readout(reference.origin);
  const size = axis === "w" || axis === "h";
  const disabled = !readout || (size && !position.resizable);
  return (
    <LengthInput
      prefix={strings.t(M[axis])}
      valuePt={axisValue(readout, axis)}
      min={size ? 0 : undefined}
      disabled={disabled}
      draft={draft?.text ?? null}
      onDraft={setText}
      onChangePt={() => {}}
      onCommitPt={(n) => {
        void commitAxis(position, axis, n, reference.origin, reference.linked);
      }}
      aria-label={strings.t(AXIS_LABEL[axis])}
    />
  );
}

function PageBoundsLeaf({ props }: LeafProps) {
  const strings = useStrings();
  const position = usePagePosition();
  const reference = useReferencePoint();
  const unit = useDocumentUnit();
  const label = typeof props?.label === "string" ? props.label : null;
  const readout = position.readout(reference.origin);
  return (
    <div
      className="flex flex-col gap-[6px]"
      data-page-bounds={position.resizable ? "edges" : "readout"}
      data-reference-point-anchor={reference.origin}
    >
      {label ? (
        <div className="text-[11.5px]" style={{ color: "var(--pg-muted-fg)" }}>
          {label}
        </div>
      ) : null}
      <div className="flex items-start gap-2">
        <SharedReferencePointGrid disabled={!readout} />
        {/* DL-11.01: X / Y and W / H stack when a value would clip in a
            narrow dock; Tab still goes X, Y, W, H. */}
        <FieldGrid
          columns={2}
          className="min-w-0 flex-1"
          // A prefix, no scrub handle: the border and the paddings.
          chrome={24}
          texts={(["x", "y", "w", "h"] as const).map((axis) => {
            const v = axisValue(readout, axis);
            return typeof v === "number"
              ? `${strings.t(M[axis])} ${formatLength(v, unit)}`
              : "";
          })}
        >
          <AxisInput axis="x" position={position} />
          <AxisInput axis="y" position={position} />
          <AxisInput axis="w" position={position} />
          <AxisInput axis="h" position={position} />
        </FieldGrid>
        <LinkControl />
      </div>
    </div>
  );
}

/** The catalog entry. */
export function pageBoundsEntry(): CatalogEntry {
  return {
    id: PAGED_INPUT_PAGE_BOUNDS,
    kind: "leaf",
    props: {
      label: "string",
      labels: "JsonValue",
      layout: "string",
      seam: "boolean",
    },
    bindings: {
      reads: [
        "selection",
        "selectionProperty:frameBounds",
        "selectionProperty:frameTransform",
      ],
      writes: ["geometry", "selectionProperty:frameBounds"],
    },
    leaf: PageBoundsLeaf,
  };
}
