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

// The resolution's steps in the image's history (image ADR 498). A
// resolution is a number beside the pixels, so the engine journals nothing
// when it changes; without a step of its own, an undo after it took the edit
// before it. That is so where the picture is the document; on a page the
// resolution stays outside the history. Each change stands behind the engine step it followed, or goes
// with it (Image size resamples and sets the resolution in one).

import type { BundleHost } from "@paged-media/plugin-api";
import { t } from "@paged-media/strings";

import type { LayerHistory } from "./engine";
import { ownPicture } from "./own-picture";
import { S } from "./session-status";

interface Change {
  /** Negative: none of the engine's. */
  id: number;
  /** The engine step it followed; null for the opened picture. */
  after: number | null;
  /** It goes with that step, and is no step of its own. */
  joined: boolean;
  from: number | null;
  to: number | null;
}

export interface PpiHistory {
  /** Set the resolution: a step of its own, or one with the engine's newest
   *  (`joined`). */
  set(ppi: number | null, joined?: boolean): void;
  /** The engine's readout with the resolution's own steps in it. */
  readout(): LayerHistory | null;
  /** Take the next undo (or redo) where it is one of these. */
  step(undo: boolean): boolean;
  /** The engine undid (or redid) the step `id`: what went with it. */
  followed(undo: boolean, id: number | undefined): void;
  clear(): void;
}

const newest = (h: LayerHistory | null) => h?.undoIds.at(-1) ?? null;

const last = <T>(list: readonly T[], test: (item: T) => boolean) =>
  [...list].reverse().find(test);

/** `names` with the changes of `mine` behind the steps they followed. */
function woven(
  ids: readonly number[],
  names: readonly string[],
  mine: readonly Change[],
  behindStart: number | null | undefined,
): { ids: number[]; names: string[] } {
  const out = { ids: [] as number[], names: [] as string[] };
  const put = (after: number | null) => {
    for (const c of mine)
      if (c.after === after) {
        out.ids.push(c.id);
        out.names.push(t(S.resolutionStep));
      }
  };
  if (behindStart !== undefined) put(behindStart);
  ids.forEach((id, i) => {
    out.ids.push(id);
    out.names.push(names[i] ?? "");
    put(id);
  });
  return out;
}

export function createPpiHistory(
  state: { ppi: number | null },
  history: () => LayerHistory | null,
  /** The bundle's host: whether a change is a step. */
  host: BundleHost,
): PpiHistory {
  let done: Change[] = [];
  let undone: Change[] = [];
  let seq = 0;

  const move = (undo: boolean, change: Change | undefined): boolean => {
    if (!change) return false;
    if (undo) {
      done = done.filter((c) => c !== change);
      undone.push(change);
    } else {
      undone = undone.filter((c) => c !== change);
      done.push(change);
    }
    state.ppi = undo ? change.from : change.to;
    return true;
  };

  return {
    set(ppi, joined = false) {
      const from = state.ppi;
      if (from === ppi) return;
      state.ppi = ppi;
      if (!ownPicture(host)) return;
      undone = [];
      const after = newest(history());
      done.push({ id: -++seq, after, joined, from, to: ppi });
    },

    readout() {
      const h = history();
      if (!h) return h;
      // An edit made since ended what could be redone, as in the engine.
      if (h.redoIds.length === 0)
        undone = undone.filter((c) => c.after === newest(h));
      const own = done.filter((c) => !c.joined);
      const back = undone.filter((c) => !c.joined).reverse();
      if (own.length === 0 && back.length === 0) return h;
      const undo = woven(h.undoIds, h.undoSteps, own, null);
      const redo = woven(h.redoIds, h.redoSteps, back, newest(h));
      return {
        ...h,
        canUndo: undo.ids.length > 0,
        canRedo: redo.ids.length > 0,
        depth: undo.ids.length,
        redoDepth: redo.ids.length,
        undoLabel: undo.names.at(-1) ?? null,
        redoLabel: redo.names[0] ?? null,
        undoSteps: undo.names,
        undoIds: undo.ids,
        redoSteps: redo.names,
        redoIds: redo.ids,
      };
    },

    step(undo) {
      const at = newest(history());
      const list = undo ? done : undone;
      return move(
        undo,
        last(list, (c) => !c.joined && c.after === at),
      );
    },

    followed(undo, id) {
      const list = undo ? done : undone;
      move(
        undo,
        last(list, (c) => c.joined && c.after === id),
      );
    },

    clear() {
      done = [];
      undone = [];
    },
  };
}
