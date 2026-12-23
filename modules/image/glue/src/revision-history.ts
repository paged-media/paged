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

// WHAT OF THE STORED REVISIONS MAY GO (image ADR 491). Undo can land on any
// revision a frame of this document had, and a copy of the frame names the
// one it was copied with. So a revision goes only when no item of the
// document names it, and only while the history takes more room than it is
// given: the oldest first. Undo past that restores the picture and says its
// layers are gone.
//
// Which items name one: the tree answers for the pages, in one read. The
// engine answers for the rest (parent pages, symbols), by keeping a part an
// item names when it is asked to delete it (engine ADR 1505).

import type {
  BundleHost,
  ElementId,
  SceneTreeNode,
} from "@paged-media/plugin-api";

import {
  blobPath,
  type CommittedMarker,
  MARKER_KEY,
  type SessionRecord,
} from "./session-store";

/** The room revisions only undo reaches may take, in bytes of layer data. */
export const HISTORY_BYTES = 256 * 1024 * 1024;

type RevisionHost = Pick<BundleHost, "document" | "parts">;

/** The frames of the pages that carry a committed session, by one read. */
export async function committedFrames(
  host: Pick<BundleHost, "document">,
): Promise<Array<{ id: ElementId; marker: Partial<CommittedMarker> }>> {
  const out: Array<{ id: ElementId; marker: Partial<CommittedMarker> }> = [];
  const walk = (nodes: readonly SceneTreeNode[]): void => {
    for (const n of nodes) {
      const value = n.pluginMetadata?.find((e) => e.key === MARKER_KEY)?.value;
      if (value && n.id) {
        try {
          const label = JSON.parse(value) as {
            v?: number;
            data?: Partial<CommittedMarker>;
          };
          if (label.v === 2 && label.data)
            out.push({ id: n.id as ElementId, marker: label.data });
        } catch {
          // Not a marker of ours to read.
        }
      }
      if (n.children) walk(n.children);
    }
  };
  walk(await host.document.tree());
  return out;
}

/** A stored record, or null when it is not one this version reads. */
export function parseRecord(raw: Uint8Array | null): SessionRecord | null {
  if (!raw) return null;
  try {
    const r = JSON.parse(new TextDecoder().decode(raw)) as SessionRecord;
    return r.v === 1 &&
      typeof r.manifest === "string" &&
      Array.isArray(r.buffers)
      ? r
      : null;
  } catch {
    return null;
  }
}

/** `r<rev>.json` (before ADR 491) or `r<rev>-<hash>.json`. */
const revisionOf = (path: string): number =>
  Number(/\/r(\d+)(?:-[0-9a-f]+)?\.json$/.exec(path)?.[1] ?? 0);

export interface Collected {
  records: number;
  buffers: number;
}

/** Collects the revisions of the documents one session commits to. */
export function createRevisionCollector(): (
  host: RevisionHost,
  budget?: number,
) => Promise<Collected> {
  // When each record was first seen here: the order of the history. What a
  // file brought along was seen together, by revision.
  const seen = new Map<string, number>();
  let clock = 0;
  // Bytes per buffer; a name is its content, so one answer holds.
  const sizes = new Map<string, number>();

  return async (host, budget = HISTORY_BYTES) => {
    const gone = { records: 0, buffers: 0 };
    const records = new Map<string, string[]>();
    for (const path of await host.parts.list("f/")) {
      if (!path.endsWith(".json")) continue;
      const record = parseRecord(await host.parts.read(path));
      // What it needs is not known, so nothing can be said to be unneeded.
      if (!record) return gone;
      const buffers = [record.manifest, ...record.buffers];
      records.set(path, buffers);
      buffers.forEach((sha, i) => {
        const size = record.sizes?.[i];
        if (typeof size === "number") sizes.set(sha, size);
      });
    }
    for (const path of [...records.keys()]
      .filter((p) => !seen.has(p))
      .sort((a, b) => revisionOf(a) - revisionOf(b)))
      seen.set(path, ++clock);

    const weigh = async (shas: Iterable<string>): Promise<number> => {
      let bytes = 0;
      for (const sha of shas) {
        if (!sizes.has(sha)) {
          const part = await host.parts.read(blobPath(sha));
          sizes.set(sha, part?.length ?? 0);
        }
        bytes += sizes.get(sha)!;
      }
      return bytes;
    };
    // All of it fits: no need to ask what is named.
    if ((await weigh(new Set([...records.values()].flat()))) <= budget)
      return gone;

    const named = new Set(
      (await committedFrames(host)).map((f) => f.marker.record),
    );
    const needed = new Set<string>();
    for (const [path, buffers] of records)
      if (named.has(path)) for (const sha of buffers) needed.add(sha);

    let room = budget;
    const goes: string[] = [];
    const history = [...records.keys()]
      .filter((p) => !named.has(p))
      .sort((a, b) => seen.get(b)! - seen.get(a)!);
    for (const path of history) {
      const more = new Set(records.get(path)!.filter((s) => !needed.has(s)));
      const bytes = goes.length > 0 ? Infinity : await weigh(more);
      if (bytes > room) {
        goes.unshift(path);
        continue;
      }
      room -= bytes;
      for (const sha of more) needed.add(sha);
    }

    const unneeded = new Set<string>();
    for (const path of goes) {
      const buffers = records.get(path)!;
      if (await host.parts.delete(path)) {
        gone.records++;
        for (const sha of buffers) unneeded.add(sha);
      } else {
        // An item off the pages names it.
        for (const sha of buffers) needed.add(sha);
      }
    }
    for (const sha of unneeded)
      if (!needed.has(sha) && (await host.parts.delete(blobPath(sha))))
        gone.buffers++;
    return gone;
  };
}
