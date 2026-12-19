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

// Direct Layout 10.03 (editor ADR 1255) — what the next drag of a core
// frame or shape tool makes, said before the pointer lands: an empty frame
// or a painted shape, and its geometry, the polygon's sides and Star read
// from the one set the Polygon and Polygon Frame tools share
// (`polygonOptionsOf`).

import { defineMessages, t } from "@paged-media/strings";

export const NEXT_DRAG = defineMessages("tools.nextDrag", {
  label: "Next drag",
  rectangleFrame: "Empty rectangular frame",
  ellipseFrame: "Empty elliptical frame",
  polygonFrame: "Empty {sides}-sided frame",
  starFrame: "Empty {points}-point star frame",
  rectangle: "Painted rectangle",
  ellipse: "Painted ellipse",
  polygon: "Painted {sides}-sided polygon",
  star: "Painted {points}-point star",
});

/** The core frame and shape tools, frames first. */
export const FRAMES_AND_SHAPES_TOOL_IDS = [
  "paged.tool.rectangleFrame",
  "paged.tool.ellipseFrame",
  "paged.tool.polygonFrame",
  "paged.tool.rectangle",
  "paged.tool.ellipse",
  "paged.tool.polygon",
] as const;

export interface NextDrag {
  /** A frame is an empty placeholder; a shape is painted. */
  kind: "frame" | "shape";
  geometry: "rectangle" | "ellipse" | "polygon" | "star";
  /** A polygon's sides, a star's points. */
  sides?: number;
}

/** What the next drag of `toolId` makes, with `polygon` the Polygon and
 *  Polygon Frame tools' shared set (`polygonOptionsOf`); null for any
 *  other tool. */
export function nextDragOf(
  toolId: string,
  polygon: { sides: number; starInset: number },
): NextDrag | null {
  const kind = toolId.endsWith("Frame") ? "frame" : "shape";
  switch (toolId) {
    case "paged.tool.rectangleFrame":
    case "paged.tool.rectangle":
      return { kind, geometry: "rectangle" };
    case "paged.tool.ellipseFrame":
    case "paged.tool.ellipse":
      return { kind, geometry: "ellipse" };
    case "paged.tool.polygonFrame":
    case "paged.tool.polygon":
      return {
        kind,
        geometry: polygon.starInset > 0 ? "star" : "polygon",
        sides: polygon.sides,
      };
    default:
      return null;
  }
}

/** The next drag, in words. */
export function nextDragWords(next: NextDrag): string {
  const frame = next.kind === "frame";
  switch (next.geometry) {
    case "rectangle":
      return t(frame ? NEXT_DRAG.rectangleFrame : NEXT_DRAG.rectangle);
    case "ellipse":
      return t(frame ? NEXT_DRAG.ellipseFrame : NEXT_DRAG.ellipse);
    case "polygon":
      return t(frame ? NEXT_DRAG.polygonFrame : NEXT_DRAG.polygon, {
        sides: next.sides ?? 0,
      });
    case "star":
      return t(frame ? NEXT_DRAG.starFrame : NEXT_DRAG.star, {
        points: next.sides ?? 0,
      });
  }
}
