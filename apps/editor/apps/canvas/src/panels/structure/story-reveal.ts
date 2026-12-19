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

// Taking the user to a story's frame (U6): select the frame (worker first,
// then the mirror and the geometry the overlays key on) and fit the
// camera on it, at most at 200 %. The Stories list does it for a story's
// first frame, its detail for any frame of the thread. Best-effort: a
// failed read leaves the selection as it was and says nothing.

import type { ElementId } from "@paged-media/client";
import {
  revealing,
  type EditorScope,
  type useCamera,
  type useCanvasClient,
  type useDocument,
  type useSelection,
} from "@paged-media/shell";

import { fitCamera, layoutPages } from "../../ui/layout";
import type { useAnimatedCamera } from "../../ui/useAnimatedCamera";

/** What a reveal acts through: the panel's hooks, handed over. */
export interface RevealDeps {
  scope: EditorScope;
  client: ReturnType<typeof useCanvasClient>;
  handle: ReturnType<typeof useDocument>["handle"];
  viewportSize: ReturnType<typeof useCamera>["viewportSize"];
  setElementSelection: ReturnType<typeof useSelection>["setElementSelection"];
  setElementGeometry: ReturnType<typeof useSelection>["setElementGeometry"];
  animateCamera: ReturnType<typeof useAnimatedCamera>;
}

/** Select text frame `frameId` and fit the camera on it. Outside the
 *  components: the React Compiler does not compile a component with a
 *  conditional inside a `try` (ADR 229). */
export async function revealFrame(
  deps: RevealDeps,
  frameId: string,
): Promise<void> {
  await revealing(deps.scope, () => selectAndFit(deps, frameId));
}

async function selectAndFit(
  {
    client,
    handle,
    viewportSize,
    setElementSelection,
    setElementGeometry,
    animateCamera,
  }: RevealDeps,
  frameId: string,
): Promise<void> {
  try {
    const id: ElementId = { kind: "textFrame", id: frameId };
    const applied = await client.setElementSelection([id], "replace");
    setElementSelection(applied);
    const geoms = await client.elementGeometry(applied);
    setElementGeometry(geoms);
    // The frame's box on its page: its bounds through its transform.
    const g = geoms[0];
    if (!g || !g.pageId || !handle) return;
    const pageIndex = handle.pageIds.indexOf(g.pageId);
    if (pageIndex < 0) return;
    const pageRect = layoutPages(handle.pageSizesPt, handle.pageOriginsPt)[
      pageIndex
    ];
    if (!pageRect) return;
    const [a, b, c, d, tx, ty] = g.itemTransform ?? [1, 0, 0, 1, 0, 0];
    const corners = [
      [g.bounds[1], g.bounds[0]],
      [g.bounds[3], g.bounds[0]],
      [g.bounds[1], g.bounds[2]],
      [g.bounds[3], g.bounds[2]],
    ].map(([x, y]) => [a * x + c * y + tx, b * x + d * y + ty]);
    const top = Math.min(...corners.map((p) => p[1]));
    const left = Math.min(...corners.map((p) => p[0]));
    const bottom = Math.max(...corners.map((p) => p[1]));
    const right = Math.max(...corners.map((p) => p[0]));
    const frameRect = {
      x: pageRect.x + left,
      y: pageRect.y + top,
      w: Math.max(right - left, 1),
      h: Math.max(bottom - top, 1),
    };
    const [vw, vh] = viewportSize;
    if (vw <= 0 || vh <= 0) return;
    const fit = fitCamera(vw, vh, frameRect);
    // A small frame would fit at an absurd zoom — cap at 200% and
    // keep the frame centred (same centring arithmetic as fitCamera).
    const scale = Math.min(fit.scale, 2);
    animateCamera(
      scale === fit.scale
        ? fit
        : {
            scale,
            tx: (vw - frameRect.w * scale) / 2 - frameRect.x * scale,
            ty: (vh - frameRect.h * scale) / 2 - frameRect.y * scale,
          },
    );
  } catch {
    // Select/reveal is additive — swallow and keep the caret click.
  }
}

/** Reveal `storyId`'s first frame (nothing for an unplaced story). */
export async function revealStoryStart(
  deps: RevealDeps,
  storyId: string,
): Promise<void> {
  const links = await deps.client.frameChain(storyId).catch(() => []);
  const first = links[0];
  if (first) await revealFrame(deps, first.frameId);
}
