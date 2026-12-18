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

// The selection's X / Y / W / H about the editor's one reference point
// (editor ADR 1254), as bar fields: the current cockpit's bar and the
// Direct Layout bar draw these, and the inspector's Transform section
// (`panels/geometry/page-bounds-leaf.tsx`) reads and writes through the
// same `usePagePosition` doors with the same origin, link and drafts, so
// a width typed in either surface lands the same edges. The rotation turns
// one object about that point too (Direct Layout 18.16), in both bars and
// the Transform panel.

import type { ElementId } from "@paged-media/client";
import {
  fieldDraftKey,
  linkedSize,
  SharedReferencePointGrid,
  useFieldDraft,
  useObjectProperty,
  useReferencePoint,
  useSelection,
  type ReferenceReadout,
} from "@paged-media/shell";
import { Icon } from "@paged-media/ui";
import { defineMessages, useStrings } from "@paged-media/strings";

import { elementKey } from "../commands/object/plans/tree";
import {
  usePagePosition,
  type PagePosition,
} from "../panels/geometry/page-position";
import { NumField, readNumber } from "./fields";

export const GEOMETRY = defineMessages("app.controlBarGeometry", {
  x: "X",
  y: "Y",
  w: "W",
  h: "H",
  xTitle: "X of the reference point (pt)",
  yTitle: "Y of the reference point (pt)",
  width: "Width (pt)",
  height: "Height (pt)",
  resizeHint:
    "Sheared, grouped or several objects resize through Transform; this is their page box",
  link: "Link width and height",
  linked: "Width and height are linked",
  origin: "Reference point",
  rotation: "Rotation",
  rotationTitle: "Rotation about the reference point (degrees)",
});

/** The axes of the geometry fields. */
export type GeometryAxis = "x" | "y" | "w" | "h";

/** The draft key of a geometry field over a selection: the bar's W and the
 *  inspector's W of the same objects share one draft. */
export function geometryDraftKey(
  axis: GeometryAxis,
  ids: readonly ElementId[],
): string | null {
  return ids.length === 0
    ? null
    : fieldDraftKey(`pageBounds.${axis}`, ids.map(elementKey));
}

/** The commit of one axis about the reference point: X / Y move the
 *  selection so the point lands there; W / H resize the one leaf about it,
 *  the other side following when proportions are linked. */
export function commitAxis(
  position: PagePosition,
  axis: GeometryAxis,
  value: number,
  origin: Parameters<PagePosition["readout"]>[0],
  linked: boolean,
): Promise<void> {
  if (axis === "x") return position.moveTo(origin, value, null);
  if (axis === "y") return position.moveTo(origin, null, value);
  const r = position.readout(origin);
  if (!r) return Promise.resolve();
  const size = linkedSize(
    r,
    axis === "w" ? value : null,
    axis === "h" ? value : null,
    linked,
  );
  return position.resizeTo(origin, size.width, size.height);
}

/** What an axis reads. */
export function axisValue(
  readout: ReferenceReadout | null,
  axis: GeometryAxis,
): number | null {
  if (!readout) return null;
  return axis === "x"
    ? readout.x
    : axis === "y"
      ? readout.y
      : axis === "w"
        ? readout.width
        : readout.height;
}

/** One geometry field of the bar. */
export function GeometryField({
  axis,
  bareLabel,
}: {
  axis: GeometryAxis;
  bareLabel?: boolean;
}) {
  const strings = useStrings();
  const position = usePagePosition();
  const reference = useReferencePoint();
  const { elementSelection } = useSelection();
  const { draft, setText } = useFieldDraft(
    geometryDraftKey(axis, elementSelection),
    "bar",
  );
  const readout = position.readout(reference.origin);
  const value = axisValue(readout, axis);
  const size = axis === "w" || axis === "h";
  const writable = readout !== null && (!size || position.resizable);
  const label = strings.t(GEOMETRY[axis]);
  const title = size
    ? position.resizable
      ? strings.t(axis === "w" ? GEOMETRY.width : GEOMETRY.height)
      : strings.t(GEOMETRY.resizeHint)
    : strings.t(axis === "x" ? GEOMETRY.xTitle : GEOMETRY.yTitle);
  return (
    <NumField
      label={label}
      title={title}
      value={value}
      unit="pt"
      min={size ? 0.1 : undefined}
      onCommit={
        writable
          ? (n) =>
              void commitAxis(
                position,
                axis,
                n,
                reference.origin,
                reference.linked,
              )
          : null
      }
      onStep={
        axis === "x"
          ? (d) => void position.moveBy(d, 0)
          : axis === "y"
            ? (d) => void position.moveBy(0, d)
            : undefined
      }
      testId={axis}
      length
      draft={draft?.text ?? null}
      onDraft={setText}
      bareLabel={bareLabel}
    />
  );
}

/** The rotation of the selection, as both bars show it: one object turns
 *  about the editor's reference point, which stays where it is on the
 *  page, as the Transform panel turns it (`rotateTo`, Direct Layout
 *  18.16); several objects or a group take the angle through the
 *  property's own door. The draft is the property's, as the shell's bar
 *  field keys it. */
export function RotationField({
  bareLabel,
  label,
  testId = "rotation",
}: {
  bareLabel?: boolean;
  label?: string;
  testId?: string;
}) {
  const strings = useStrings();
  const position = usePagePosition();
  const reference = useReferencePoint();
  const field = useObjectProperty({ path: "frameRotationAngle" });
  const { draft, setText } = useFieldDraft(
    field.addresses.length > 0
      ? fieldDraftKey("frameRotationAngle", field.addresses)
      : null,
    "bar",
  );
  const commit = field.commit;
  return (
    <NumField
      label={label ?? strings.t(GEOMETRY.rotation)}
      title={
        field.error
          ? `${strings.t(GEOMETRY.rotationTitle)} — ${field.error}`
          : strings.t(GEOMETRY.rotationTitle)
      }
      value={readNumber(field)}
      unit="°"
      onCommit={
        commit
          ? (n) =>
              void position.rotateTo(reference.origin, n).then((turned) => {
                if (!turned) void commit(n);
              })
          : null
      }
      testId={testId}
      fieldState={field.state.state}
      draft={draft?.text ?? null}
      onDraft={setText}
      bareLabel={bareLabel}
    />
  );
}

/** The reference point, as the bar shows it. */
export function OriginControl({ disabled }: { disabled?: boolean }) {
  return (
    <span data-control-field="origin" style={{ display: "inline-flex" }}>
      <SharedReferencePointGrid disabled={disabled} size={8} />
    </span>
  );
}

/** Link W and H (the shared link the inspector shows too). */
export function LinkControl() {
  const strings = useStrings();
  const reference = useReferencePoint();
  return (
    <button
      type="button"
      data-control-field="link"
      aria-pressed={reference.linked}
      aria-label={strings.t(GEOMETRY.link)}
      title={strings.t(reference.linked ? GEOMETRY.linked : GEOMETRY.link)}
      onClick={() => reference.setLinked(!reference.linked)}
      style={{
        width: 24,
        height: 24,
        padding: 0,
        border: "none",
        borderRadius: "var(--radius-sm)",
        background: reference.linked ? "var(--pg-selected-ref)" : "transparent",
        color: reference.linked ? "var(--pg-link)" : "var(--chrome-icon)",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: "pointer",
      }}
    >
      <Icon name="ui-linked" size={14} />
    </button>
  );
}
