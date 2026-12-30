// The selection of each frame whose image closed, kept so a script can
// still filter within it (the session's `liveSelection`). A few frames of
// each open document, newest last; a frame that opens again takes its live
// selection instead. Element ids are per document, so each document keeps
// its own (the session holds one store per document).
//
// Each is tied to the stored revision of the frame it was made on (the
// marker's record, null for a frame with none), so it is never laid over
// pixels a later edit moved: a canvas operation committed through the
// object model carries it along to the revision it makes (`follow`),
// keeping the old one for an undo, and a revision it was not carried to
// answers that the image changed since.

import type { Coverage, ObjectEngine } from "./object-engine";

export interface KeptSelection {
  record: string | null;
  width: number;
  height: number;
  coverage: Uint8Array;
}

const KEEP_FRAMES = 4;
/** Revisions a frame's kept selection is carried to, at most. */
const KEEP_REVISIONS = 8;

/** The never-matching record of a selection made on canvas changes not
 *  committed yet (the document's image is not the one it was made on). */
export const UNCOMMITTED = "\u0000uncommitted";

/** The newest of `kept` made on (or carried to) revision `record`. */
export function keptOn(
  kept: readonly KeptSelection[],
  record: string | null,
): KeptSelection | null {
  for (let i = kept.length - 1; i >= 0; i--)
    if (kept[i]!.record === record) return kept[i]!;
  return null;
}

/** One document's kept selections. */
export interface KeptSelections {
  /** `frameId`'s image closes with `selection`, or with none. */
  keep(frameId: string, selection: KeptSelection | null): void;
  /** `frameId`'s image opens: what it kept, kept no longer. */
  take(frameId: string): readonly KeptSelection[];
  /** The one kept on revision `record` (the newest when undefined). */
  on(frameId: string, record: string | null | undefined): KeptSelection | null;
  has(frameId: string): boolean;
  /** Canvas operations took `frameId` from revision `from` to `to`. */
  follow(
    frameId: string,
    from: string | null,
    to: string,
    ops: readonly string[],
  ): void;
}

export function createKeptSelections(
  /** What a canvas operation makes of a selection. */
  after: ObjectEngine["selectionAfter"],
): KeptSelections {
  const frames = new Map<string, KeptSelection[]>();
  return {
    keep(frameId, selection) {
      frames.delete(frameId);
      if (!selection) return;
      frames.set(frameId, [selection]);
      for (const k of frames.keys()) {
        if (frames.size <= KEEP_FRAMES) break;
        frames.delete(k);
      }
    },
    take(frameId) {
      const kept = frames.get(frameId) ?? [];
      frames.delete(frameId);
      return kept;
    },
    on(frameId, record) {
      const all = frames.get(frameId) ?? [];
      return record === undefined ? (all.at(-1) ?? null) : keptOn(all, record);
    },
    has: (frameId) => (frames.get(frameId)?.length ?? 0) > 0,
    follow(frameId, from, to, ops) {
      const kept = frames.get(frameId);
      const base = kept ? keptOn(kept, from) : null;
      if (!kept || !base) return;
      let next: Coverage | null = base;
      for (const op of ops) {
        if (!next) break;
        next = after(op, next);
      }
      if (!next) return;
      kept.push({ ...next, record: to });
      while (kept.length > KEEP_REVISIONS) kept.shift();
    },
  };
}
