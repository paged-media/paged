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

// What the next drawn object wears, as the fill and stroke wells show it
// with nothing selected (the control bar, the rail's squares, the Swatches
// panel's New object default). The rule is the drawing tools' own
// (`@paged-media/helpers` graphic-default): the document's defaults, else
// its `[Normal Graphics Frame]`, else InDesign's (no fill, 1 pt black). A
// new document names none, and its shapes are drawn with a black stroke.

import { useEffect, useState } from "react";
import { onDocumentChange, type CanvasClient } from "@paged-media/client";
import {
  NORMAL_GRAPHICS_FRAME_STYLE,
  graphicPaintFromStyle,
  newObjectPaint,
  type GraphicPaint,
} from "@paged-media/helpers";

import { useDocumentMeta } from "../catalog/use-collection";
import { useCanvasClient } from "../state/canvas-client-context";

/** None as a default of the document: a choice, where an unset default
 *  falls back to the style's. */
export const NO_PAINT = "Swatch/None";

/** The document's own `[Normal Graphics Frame]`, when it has one. */
export async function normalGraphicsFramePaint(
  client: Pick<CanvasClient, "send">,
): Promise<GraphicPaint | null> {
  const reply = await client.send({
    kind: "requestStyleProperties",
    payload: { collection: "object", styleId: NORMAL_GRAPHICS_FRAME_STYLE },
  });
  if (reply.kind !== "styleProperties" || !reply.payload.result) return null;
  return graphicPaintFromStyle(reply.payload.result);
}

/** That style's paint, read again when the document changes (`null`: the
 *  document has no such style, or it is not read yet). */
export function useNormalGraphicsFramePaint(): GraphicPaint | null {
  const client = useCanvasClient();
  const [paint, setPaint] = useState<GraphicPaint | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      void normalGraphicsFramePaint(client)
        .catch(() => null)
        .then((next) => {
          if (!cancelled) setPaint(next);
        });
    load();
    const off = onDocumentChange(client, load);
    return () => {
      cancelled = true;
      off();
    };
  }, [client]);
  return paint;
}

/** The paint of the next drawn object; `null` until the document's
 *  defaults are read. */
export function useNewObjectPaint(): GraphicPaint | null {
  const meta = useDocumentMeta();
  const style = useNormalGraphicsFramePaint();
  return meta && newObjectPaint(meta, style);
}
