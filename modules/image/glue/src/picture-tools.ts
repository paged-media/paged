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

// The image tools where the picture is the document (image ADR 498): the
// letters their people know, which in the page editor are the page's tools',
// and names that need not tell them from a tool for pages.

import type {
  BundleHost,
  Disposable,
  ToolContribution,
} from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

const PICTURE_TOOL = defineMessages("image.pictureTool", {
  needsGpu: "Needs WebGPU",
});

const TOOL = "media.paged.image.tool.";

/** The tools' keys. One that is not here is in its family's flyout. */
const TOOL_KEYS: Readonly<Record<string, string>> = {
  move: "v",
  marqueeRect: "m",
  marqueeEllipse: "shift+m",
  lasso: "l",
  "polygonal-lasso": "shift+l",
  quickSelect: "w",
  magicWand: "shift+w",
  crop: "c",
  perspectiveCrop: "shift+c",
  colorSampler: "i",
  ruler: "shift+i",
  heal: "j",
  spotHeal: "shift+j",
  brush: "b",
  pencil: "shift+b",
  clone: "s",
  historyBrush: "y",
  eraser: "e",
  backgroundEraser: "shift+e",
  gradient: "g",
  bucket: "shift+g",
  dodge: "o",
  burn: "shift+o",
  pen: "p",
  type: "t",
  pathSelect: "a",
  directSelect: "shift+a",
  rectangleShape: "u",
  ellipseShape: "shift+u",
};

/** The tools that say "(raster)" beside the page's own of the same name. */
const PLAIN_NAMES = new Set(["brush", "pencil", "eraser"]);

/** A tool as the application has it: its own key, and a name that need not
 *  tell it from a tool for pages. */
export function pictureTool<
  T extends Pick<ToolContribution, "id" | "title" | "shortcut">,
>(tool: T): T {
  const name = tool.id.slice(TOOL.length);
  const { shortcut: _, ...rest } = tool;
  const key = TOOL_KEYS[name];
  return {
    ...(rest as T),
    title: PLAIN_NAMES.has(name)
      ? tool.title.replace(/\s*\([^)]*\)$/, "")
      : tool.title,
    ...(key ? { shortcut: key } : {}),
  };
}

/** The tools whose every result is a GPU kernel's. The others keep their
 *  CPU path: the selections, Crop, Remove, Content-Aware Move, the paths,
 *  shapes and type, and what only inspects. */
const GPU_TOOLS = new Set(
  (
    "move transform perspectiveCrop brush pencil mixerBrush colorReplacement " +
    "historyBrush artHistoryBrush eraser backgroundEraser magicEraser bucket " +
    "gradient clone heal spotHeal patch redEye dodge burn sponge blur sharpen " +
    "smudge"
  ).split(" "),
);

/** Whether only the GPU runs the tool `id`. */
export const needsGpu = (id: string): boolean =>
  GPU_TOOLS.has(id.slice(TOOL.length));

/** The tools to take back where there is no GPU, by their module's host. */
const waiting = new WeakMap<BundleHost, Set<() => void>>();

/** Contributes `tool`, and contributes it again as unavailable when the
 *  engine finds no GPU ({@link noGpuFound}). */
export function contributeWhereItRuns(
  host: BundleHost,
  tool: ToolContribution,
  contribute: (tool: ToolContribution) => Disposable,
): Disposable {
  let now = contribute(tool);
  const off = () => {
    now.dispose();
    now = contribute({ ...tool, unavailable: t(PICTURE_TOOL.needsGpu) });
  };
  const tools = waiting.get(host) ?? new Set();
  waiting.set(host, tools.add(off));
  return {
    dispose() {
      tools.delete(off);
      now.dispose();
    },
  };
}

/** The engine is up and has no GPU: its tools say so. */
export function noGpuFound(host: BundleHost): void {
  const tools = waiting.get(host);
  waiting.delete(host);
  for (const off of tools ?? []) off();
}
