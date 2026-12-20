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

// The image path bar (Direct Layout 09.56): with an image pen, path or
// shape tool in hand the bar names the image as the path's owner — the
// Destination is an image path (or a shape layer, or the layer's pixels,
// by the tool's mode), never a page path — then the path and its points,
// and Convert makes a pixel selection of it. With Path or Direct
// selection in hand it also reads the path operation a new component
// joins with (10.19); the drawing tools set it as their own option.

import type {
  ControlContribution,
  ControlGroupContribution,
} from "@paged-media/plugin-api";
import { BarButton, BarReadout } from "@paged-media/panel-kit";
import { t } from "@paged-media/strings";

import type { ImageSession } from "../session";
import { follow, toolContext, useFollowed, type Followed } from "./kit";
import { IMG_BAR } from "./messages";

/** The image's vector tools (vector-contrib.ts). */
export const SHAPE_TOOLS = [
  "rectangleShape",
  "ellipseShape",
  "polygonShape",
  "lineShape",
  "customShape",
] as const;
export const PATH_TOOLS = [
  "pen",
  "freeformPen",
  "pathSelect",
  "directSelect",
  ...SHAPE_TOOLS,
] as const;

/** The tools that pick paths rather than draw them: no option of theirs
 *  sets the operation, so the bar reads it. */
const SELECT_TOOLS = ["pathSelect", "directSelect"] as const;

const GROUP = "media.paged.image.bar.path";
const id = (k: string) => `media.paged.image.bar.path.${k}`;

/** The path operations by their PSD number (vector-session's `op`). */
const OPERATIONS = [
  "opExclude",
  "opCombine",
  "opSubtract",
  "opIntersect",
] as const;

export interface PathReading {
  destination: "imagePath" | "shapeLayer" | "pixelFill" | "vectorMask";
  /** The operation a new component joins with. */
  operation: (typeof OPERATIONS)[number];
  /** The path the tools edit, or null (the Pen starts a work path). */
  path: { id: number; name: string; anchors: number } | null;
  /** The layer whose vector mask is the target. */
  maskLayer: string | null;
}

const operationOf = (op: number): PathReading["operation"] =>
  OPERATIONS[op] ?? "opCombine";

export function pathReading(session: ImageSession): PathReading {
  const vectors = session.vectors();
  const target = vectors.activeTarget();
  const paths = session.masking().state().info.paths;
  if (target?.kind === "vectorMask") {
    const layer = session
      .state()
      .layers.layers.find((l) => l.index === target.layer);
    return {
      destination: "vectorMask",
      operation: operationOf(vectors.state().op),
      path: null,
      maskLayer: layer?.name ?? null,
    };
  }
  const chosen =
    target?.kind === "path"
      ? paths.find((p) => p.id === target.id)
      : paths.find((p) => p.work);
  const mode = vectors.state().mode;
  return {
    destination:
      mode === "shape"
        ? "shapeLayer"
        : mode === "pixels"
          ? "pixelFill"
          : "imagePath",
    operation: operationOf(vectors.state().op),
    path: chosen
      ? { id: chosen.id, name: chosen.name, anchors: chosen.anchors }
      : null,
    maskLayer: null,
  };
}

/** Path ▸ Make Selection over the bar's path. */
export function convertPathToSelection(session: ImageSession): boolean {
  const path = pathReading(session).path;
  return path ? session.masking().makeSelectionFromPath(path.id) : false;
}

export function pathBar(session: ImageSession): {
  groups: ControlGroupContribution[];
  controls: ControlContribution[];
} {
  const contexts = PATH_TOOLS.map(toolContext);
  const reading: Followed<PathReading> = follow(session, () =>
    pathReading(session),
  );
  const Destination = () => {
    const now = useFollowed(reading);
    return (
      <BarReadout
        id="image.path.destination"
        text={t(IMG_BAR[now.destination])}
      />
    );
  };
  const Path = () => {
    const now = useFollowed(reading);
    const text =
      now.maskLayer !== null
        ? `${t(IMG_BAR.vectorMask)} · ${now.maskLayer}`
        : (now.path?.name ?? t(IMG_BAR.newWorkPath));
    return <BarReadout id="image.path.name" text={text} />;
  };
  const Points = () => {
    const now = useFollowed(reading);
    return (
      <BarReadout
        id="image.path.points"
        text={String(now.path?.anchors ?? 0)}
      />
    );
  };
  const Operation = () => {
    const now = useFollowed(reading);
    return (
      <BarReadout id="image.path.operation" text={t(IMG_BAR[now.operation])} />
    );
  };
  const Convert = () => {
    const now = useFollowed(reading);
    return (
      <BarButton
        id="image.path.convert"
        label={t(IMG_BAR.toSelection)}
        unavailable={now.path ? null : t(IMG_BAR.noPath)}
        onClick={() => void convertPathToSelection(session)}
      />
    );
  };
  const control = (
    k: string,
    label: string,
    minWidth: number,
    priority: number,
    render: ControlContribution["render"],
    only: readonly string[] = contexts,
  ): ControlContribution => ({
    id: id(k),
    label,
    contexts: only,
    group: GROUP,
    type: "custom",
    minWidth,
    priority,
    render,
  });
  return {
    groups: [
      {
        id: GROUP,
        label: t(IMG_BAR.pathGroup),
        contexts,
        order: 5,
        priority: 85,
      },
    ],
    controls: [
      control("destination", t(IMG_BAR.destination), 80, 95, () => (
        <Destination />
      )),
      control("name", t(IMG_BAR.path), 80, 80, () => <Path />),
      control("points", t(IMG_BAR.points), 32, 70, () => <Points />),
      control(
        "operation",
        t(IMG_BAR.operation),
        120,
        78,
        () => <Operation />,
        SELECT_TOOLS.map(toolContext),
      ),
      control("convert", t(IMG_BAR.convert), 72, 75, () => <Convert />),
    ],
  };
}
