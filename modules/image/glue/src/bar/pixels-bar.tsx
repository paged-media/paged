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

// The Pixels and crop header (Direct Layout 10.14): ahead of the tool's
// own controls, the layer the tool changes, the selected bounds it moves
// or keeps, and the size in image pixels the image comes out at: the crop
// rect for Crop, the quad's upright size for Perspective crop, the canvas
// for Move and Transform.

import type {
  ControlContribution,
  ControlGroupContribution,
} from "@paged-media/plugin-api";
import { BarButton, BarReadout } from "@paged-media/panel-kit";
import { t } from "@paged-media/strings";
import { useSyncExternalStore } from "react";

import {
  perspectiveCropSize,
  type PerspectiveCropMachine,
} from "../perspective-crop-tool";
import { ownPicture } from "../own-picture";
import type { ImageSession } from "../session";
import { activeLayer } from "../landing";
import { follow, toolContext, useFollowed } from "./kit";
import { IMG_BAR } from "./messages";

const GROUP = "media.paged.image.bar.pixels";
const id = (k: string) => `media.paged.image.bar.pixels.${k}`;

/** The family's tools whose bar leads with the header. */
const TOOLS = ["move", "transform", "crop", "perspectiveCrop"] as const;
type PixelsTool = (typeof TOOLS)[number];

/** "2 × 1 px at 0, 0" for the selection, or the whole layer. */
export function selectedBounds(session: ImageSession): string {
  const sel = session.state().selection;
  if (!sel || sel.w <= 0 || sel.h <= 0) return t(IMG_BAR.boundsNone);
  return t(IMG_BAR.boundsOf, { w: sel.w, h: sel.h, x: sel.x, y: sel.y });
}

/** The image's size in px after `tool` applies, or null with no image. */
export function outputSize(
  session: ImageSession,
  crop: PerspectiveCropMachine,
  tool: PixelsTool,
): { width: number; height: number } | null {
  const source = session.state().source;
  if (!source) return null;
  if (tool === "crop") {
    const r = session.cropMachine()?.state().rect;
    if (r && r.w > 0 && r.h > 0)
      return { width: Math.round(r.w), height: Math.round(r.h) };
  }
  if (tool === "perspectiveCrop") {
    const q = crop.quad();
    if (q) return perspectiveCropSize(q);
  }
  return { width: source.width, height: source.height };
}

export function pixelsBar(
  session: ImageSession,
  crop: PerspectiveCropMachine,
): { groups: ControlGroupContribution[]; controls: ControlContribution[] } {
  const contexts = TOOLS.map(toolContext);
  const toolOf = (context: string): PixelsTool =>
    TOOLS[Math.max(0, contexts.indexOf(context))]!;
  const layer = follow(session, () => activeLayer(session)?.name ?? "—");
  const bounds = follow(session, () => selectedBounds(session));
  const Layer = () => (
    <BarReadout id="image.pixels.layer" text={useFollowed(layer)} />
  );
  const Bounds = () => (
    <BarReadout id="image.pixels.bounds" text={useFollowed(bounds)} />
  );
  const Output = ({ tool }: { tool: PixelsTool }) => {
    // The session, the crop rect and the quad: whichever moves, the size
    // is read again (a key keeps the snapshot stable).
    const read = () => {
      const size = outputSize(session, crop, tool);
      return size
        ? t(IMG_BAR.outputOf, { w: size.width, h: size.height })
        : "—";
    };
    const text = useSyncExternalStore(
      (listener) => {
        const subs = [
          session.onDidChange(listener),
          { dispose: crop.onChange(listener) },
        ];
        let rect = session.cropMachine();
        let unRect = rect?.onChange(listener) ?? null;
        const again = session.onDidChange(() => {
          if (session.cropMachine() === rect) return;
          unRect?.();
          rect = session.cropMachine();
          unRect = rect?.onChange(listener) ?? null;
        });
        return () => {
          subs.forEach((s) => s.dispose());
          again.dispose();
          unRect?.();
        };
      },
      read,
      read,
    );
    return <BarReadout id="image.pixels.output" text={text} />;
  };
  const control = (
    k: string,
    label: string,
    priority: number,
    minWidth: number,
    render: ControlContribution["render"],
  ): ControlContribution => ({
    id: id(k),
    label,
    contexts,
    group: GROUP,
    type: "custom",
    priority,
    minWidth,
    render,
  });
  return {
    groups: [
      {
        id: GROUP,
        label: t(IMG_BAR.pixelsGroup),
        contexts,
        // At the top: after the Target, ahead of the tool's own groups.
        order: 1,
        priority: 95,
        collapse: "never",
      },
    ],
    controls: [
      control("layer", t(IMG_BAR.layer), 90, 72, () => <Layer />),
      control("bounds", t(IMG_BAR.selectedBounds), 88, 120, () => <Bounds />),
      control("output", t(IMG_BAR.output), 92, 80, ({ context }) => (
        <Output tool={toolOf(context)} />
      )),
      // Where the picture is the document, the crop is applied beside what it
      // comes out at, not in the adjustments' panel.
      ...(ownPicture(session)
        ? [
            {
              ...control("cropApply", t(IMG_BAR.cropPicture), 91, 64, () => (
                <BarButton
                  id="image.pixels.crop"
                  label={`✓ ${t(IMG_BAR.apply)}`}
                  onClick={() => void session.commitCrop()}
                />
              )),
              contexts: [toolContext("crop")],
            },
          ]
        : []),
    ],
  };
}
