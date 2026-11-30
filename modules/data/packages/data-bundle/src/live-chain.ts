// The live frame chain a story flows through (D-12), read from the host.

import type { BundleHost, ElementId } from "@paged-media/plugin-api";

/** One frame in a live chain, the shape the engine paginates over
 *  (`FrameCapacity`): `frame`/`page` ids + the content-box `heightPt`. The
 *  engine deserializes camelCase (`heightPt`, verified by the e2e harness). */
export interface LiveFrameCapacity {
  frame: string;
  page: string;
  heightPt: number;
}

/** Read the LIVE host frame chain for a story (D-12): the ordered frame thread
 *  (`host.document.frameChain`) + each frame's content-box height
 *  (`elementGeometry` bounds → bottom−top). Replaces the caller-supplied chain
 *  the paginator was built ahead of (like sheet S-05's `lowerPaginatedToChain`).
 *  Returns `[]` when the story has no frame (the engine reports overflow). */
export async function readLiveChain(
  host: BundleHost,
  storyId: string,
): Promise<LiveFrameCapacity[]> {
  let links: readonly {
    frameId: string;
    next: string | null;
    overflow: boolean;
  }[] = [];
  try {
    links = await host.document.frameChain(storyId);
  } catch {
    return [];
  }
  if (links.length === 0) return [];
  const ids = links.map(
    (l) => ({ kind: "textFrame", id: l.frameId }) as ElementId,
  );
  let geom: {
    id: ElementId;
    pageId: string;
    bounds: [number, number, number, number];
  }[] = [];
  try {
    geom = (await host.document.elementGeometry(ids)) as never;
  } catch {
    geom = [];
  }
  const byId = new Map(geom.map((g) => [(g.id as { id: string }).id, g]));
  return links.map((l) => {
    const g = byId.get(l.frameId);
    const [top, , bottom] = g?.bounds ?? [0, 0, 0, 0];
    return {
      frame: l.frameId,
      page: g?.pageId ?? "",
      heightPt: Math.max(0, bottom - top),
    };
  });
}
