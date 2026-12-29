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

// The control bar's object context (CB-2a; editor ADR 1254): what the bar
// shows for page items (the brief's studies).
//
//   paged.layout.object    Transform: the reference point, X / Y / W / H
//                          about it (a scrub of a field previews live and
//                          is one undo step) and the link; Fill (the
//                          selection's fill, a swatch, None or Mixed);
//                          Stroke; Rotation and opacity; Arrange (09.06)
//   paged.layout.rotated   Size: the local size in the item's own axes and
//                          the box it covers on the page, and Transform…,
//                          which opens Transform about the same reference
//                          point (09.07)

import {
  useObjectProperty,
  useReferencePoint,
  useRegistries,
  type ControlContribution,
  type ControlGroupContribution,
} from "@paged-media/shell";
import { BAR_CONTEXT } from "@paged-media/shell/control-bar-ui";
import { defineMessages, t, useStrings } from "@paged-media/strings";
import { formatLengthPair, useDocumentUnit } from "@paged-media/ui";

import { usePagePosition } from "../../panels/geometry/page-position";
import {
  GeometryField,
  LinkControl,
  OriginControl,
  RotationField,
} from "../geometry";
import { BarButton, BarReadout, PaintControl } from "./kit";
import { OB } from "./messages";
import { barContribution, type BarContribution } from "./types";

// The host controls' words these keep (their German is the bar's since
// CB-1b).
const HC = defineMessages("app.hostControls", {
  transform: "Transform",
  origin: "Origin",
  link: "Link",
  rotationOpacity: "Rotation and opacity",
  rotation: "Rotation",
  stroke: "Stroke",
  opacity: "Opacity",
  arrange: "Arrange",
  bringToFront: "Bring to front",
  sendToBack: "Send to back",
});

const OBJECT = [BAR_CONTEXT.object] as const;
const ROTATED = [BAR_CONTEXT.rotated] as const;

/** The Transform panel: its Object section reads the editor's one
 *  reference point, so opening it keeps the pivot the bar shows. */
export const TRANSFORM_PANEL = "paged.object-transform";

function AxisX() {
  return <GeometryField axis="x" bareLabel />;
}
function AxisY() {
  return <GeometryField axis="y" bareLabel />;
}
function AxisW() {
  return <GeometryField axis="w" bareLabel />;
}
function AxisH() {
  return <GeometryField axis="h" bareLabel />;
}
function Origin() {
  return <OriginControl />;
}

/** The selection's fill (09.06). */
function Fill() {
  const strings = useStrings();
  const field = useObjectProperty({ path: "frameFillColor" });
  return (
    <PaintControl field={field} testId="fill" label={strings.t(OB.fillTitle)} />
  );
}

/** The width and height in the item's own axes (09.07). */
function LocalSize() {
  const strings = useStrings();
  const unit = useDocumentUnit();
  const position = usePagePosition();
  const { origin } = useReferencePoint();
  const r = position.readout(origin);
  return (
    <BarReadout testId="local-size" title={strings.t(OB.localSizeTitle)}>
      {r ? formatLengthPair(r.width, r.height, unit) : "—"}
    </BarReadout>
  );
}

/** The rotation turns one object about the reference point (18.16). */
function Rotation() {
  return <RotationField bareLabel testId="paged.layout.rotation" />;
}

/** The box it covers on the page: what a turn changes (09.07). */
function PageBounds() {
  const strings = useStrings();
  const unit = useDocumentUnit();
  const { box } = usePagePosition();
  return (
    <BarReadout testId="page-bounds" title={strings.t(OB.pageBoundsTitle)}>
      {box
        ? formatLengthPair(box.right - box.left, box.bottom - box.top, unit)
        : "—"}
    </BarReadout>
  );
}

/** Transform…: the Transform panel, about the bar's reference point. */
export function OpenTransform() {
  const strings = useStrings();
  const registries = useRegistries();
  return (
    <BarButton
      testId="open-transform"
      title={strings.t(OB.transformTitle)}
      onClick={() =>
        void registries.commands
          .invoke(`paged.panel.show.${TRANSFORM_PANEL}`)
          .catch(() => {})
      }
    >
      {strings.t(OB.transformMore)}
    </BarButton>
  );
}

export function selectionContribution(): BarContribution {
  const { g, c } = barContribution();
  const groups: ControlGroupContribution[] = [
    g("transform", t(HC.transform), OBJECT, 10, {
      priority: 90,
      collapse: "label",
      detail: { panel: TRANSFORM_PANEL },
      compact: { hides: ["paged.layout.link"] },
    }),
    // The sizes of a turned object are read, not worked with: they go to
    // their label before a control leaves the bar.
    g("size", t(OB.size), ROTATED, 11, {
      priority: 50,
      collapse: "label",
      detail: { panel: TRANSFORM_PANEL },
    }),
    // Ahead of rotation, opacity and arranging; behind what a workspace, a
    // picture or a text frame brings (60 and up).
    g("fill", t(OB.fill), OBJECT, 12, {
      priority: 59,
      detail: { panel: "paged.swatches" },
    }),
    // The weight on the bar; the rest of the stroke (type, dash, the gap's
    // colour, arrowheads) in the Stroke panel its ↗ opens.
    g("stroke", t(HC.stroke), OBJECT, 14, {
      priority: 58,
      detail: { panel: "paged.stroke" },
    }),
    g("rotationOpacity", t(HC.rotationOpacity), OBJECT, 20, {
      priority: 56,
      detail: { panel: TRANSFORM_PANEL },
    }),
    g("arrange", t(HC.arrange), OBJECT, 40, { priority: 45 }),
  ];
  const controls: ControlContribution[] = [
    c("origin", "transform", t(HC.origin), OBJECT, {
      minWidth: 36,
      render: Origin,
    }),
    c("x", "transform", "X", OBJECT, {
      type: "length",
      minWidth: 88,
      render: AxisX,
    }),
    c("y", "transform", "Y", OBJECT, {
      type: "length",
      minWidth: 88,
      render: AxisY,
    }),
    c("w", "transform", "W", OBJECT, {
      type: "length",
      minWidth: 88,
      render: AxisW,
    }),
    c("h", "transform", "H", OBJECT, {
      type: "length",
      minWidth: 88,
      render: AxisH,
    }),
    c("link", "transform", t(HC.link), OBJECT, {
      type: "toggle",
      minWidth: 28,
      render: LinkControl,
    }),
    c("localSize", "size", t(OB.localSize), ROTATED, {
      type: "readout",
      minWidth: 104,
      render: LocalSize,
    }),
    c("pageBounds", "size", t(OB.pageBounds), ROTATED, {
      type: "readout",
      minWidth: 104,
      render: PageBounds,
    }),
    c("openTransform", "size", t(OB.resize), ROTATED, {
      type: "action",
      command: `paged.panel.show.${TRANSFORM_PANEL}`,
      minWidth: 88,
      render: OpenTransform,
    }),
    c("fill", "fill", t(OB.fill), OBJECT, {
      type: "swatch",
      property: "frameFillColor",
      minWidth: 112,
      aliases: ["colour", "color", "paint"],
      render: Fill,
    }),
    c("rotation", "rotationOpacity", t(HC.rotation), OBJECT, {
      type: "angle",
      property: "frameRotationAngle",
      minWidth: 72,
      render: Rotation,
    }),
    c("stroke", "stroke", t(HC.stroke), OBJECT, {
      type: "number",
      unitPolicy: "points",
      property: "frameStrokeWeight",
    }),
    c("opacity", "rotationOpacity", t(HC.opacity), OBJECT, {
      type: "percent",
      property: "frameOpacity",
    }),
    c("bringToFront", "arrange", t(HC.bringToFront), OBJECT, {
      type: "action",
      command: "paged.object.bringToFront",
    }),
    c("sendToBack", "arrange", t(HC.sendToBack), OBJECT, {
      type: "action",
      command: "paged.object.sendToBack",
    }),
  ];
  return { groups, controls };
}
