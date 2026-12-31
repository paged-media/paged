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

import type { BundleHost, ElementId } from "@paged-media/plugin-api";

import type { DataEngineLike } from "./engine";
import { measureWords, storyFaces, storyFont } from "./merge";

/** Whether a story's text overflows its frames (`frameIds`, in chain order)
 *  as the engine wraps it at the host's advances through each frame in turn
 *  (the host's own layout reported none: a host without fonts never does).
 *  Each run is measured in its own face (the font, style and size it sets,
 *  the story's where it sets none); a wasm without the run rule measures the
 *  story at one face. False where it cannot be measured. */
export async function measuredOverset(
  host: BundleHost,
  e: DataEngineLike | null,
  storyId: string,
  frameIds: readonly string[],
): Promise<boolean> {
  if (!e?.text_words || !e.text_overset) return false;
  // A threaded story needs the chain rule; a wasm without it measures
  // one-frame stories only.
  if (frameIds.length > 1 && !e.text_overset_chain && !e.text_overset_runs)
    return false;
  const content = await host.document.storyContent(storyId);
  if (!content) return false;
  const text = content.paragraphs
    .map((p) => p.runs.map((r) => r.text).join(""))
    .join("\n")
    .replace(/[\r\u2028\u2029]/g, "\n")
    .replace(/\n+$/, "");
  if (text === "") return false;
  const geom = (await host.document.elementGeometry(
    frameIds.map((id) => ({ kind: "textFrame", id }) as ElementId),
  )) as {
    id?: ElementId;
    bounds?: [number, number, number, number];
  }[];
  const boxes: [number, number][] = [];
  for (const [i, id] of frameIds.entries()) {
    const g = geom.find((x) => String(x.id?.id) === id) ?? geom[i];
    if (!g?.bounds) return false;
    const [top, left, bottom, right] = g.bounds;
    boxes.push([right - left, bottom - top]);
  }
  if (e.text_run_words && e.text_overset_runs) {
    // Each run in its own face: a story of several sizes is judged at
    // each (the run rule is the chain rule for one face).
    const faces = await storyFaces(host, storyId, text, content);
    const words = e.text_run_words(faces.runs) as string[][];
    const metrics = await measureWords(
      host,
      { frames: faces.fonts.map((font) => ({ font })) } as never,
      faces.fonts.map((_, i) => words[i] ?? []),
    );
    return e.text_overset_runs(faces.runs, boxes, metrics);
  }
  const font = await storyFont(host, storyId, text);
  const words = e.text_words(text) as string[];
  const [metrics] = await measureWords(host, { frames: [{ font }] } as never, [
    words,
  ]);
  return boxes.length === 1
    ? e.text_overset(text, boxes[0]![0], boxes[0]![1], metrics)
    : e.text_overset_chain!(text, boxes, metrics);
}
