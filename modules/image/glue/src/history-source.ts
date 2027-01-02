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

// What the History and Art history brushes paint from (image ADR 477;
// Direct Layout 10.15): the chosen state by name, why they cannot paint
// now, and the pixels of the active layer that state could bring back. The
// comparison walks the layer, so its answer is kept until the layer, its
// history or the source changes.

import { defineMessages, t } from "@paged-media/strings";

import type { HistorySource } from "./brush-dynamics";
import type { EditRegion } from "./edit-region";
import type { ImageEngine, LayerHistory, LayerStackInfo } from "./engine";
import { lockReason } from "./layer-locks";

const M = defineMessages("image.historySection", {
  sourceOpen: "As opened",
  sourcePrevious: "Before the last edit",
  sourceStep: "After: {label}",
  sourceSnapshot: "Snapshot: {name}",
  sourceGone: "No longer kept",
  refusalMask:
    "History brushes restore a layer's pixels. Set the target to Pixels.",
  refusalKind:
    "Layer “{name}” has no pixels of its own. Choose a pixel layer to restore.",
  refusalGone:
    "This source is no longer kept, or the image changed size since. Choose another source.",
});

/** The History brush's choices for this history. */
export function historySourceChoices(
  history: LayerHistory | null,
): Array<{ value: HistorySource; label: string }> {
  const out: Array<{ value: HistorySource; label: string }> = [
    { value: "open", label: t(M.sourceOpen) },
    { value: "previous", label: t(M.sourcePrevious) },
  ];
  if (!history) return out;
  for (const s of history.snapshots)
    out.push({
      value: `snapshot:${s.id}`,
      label: t(M.sourceSnapshot, { name: s.name }),
    });
  const steps = (labels: readonly string[], ids: readonly number[]) =>
    labels.forEach((label, i) => {
      const id = ids[i];
      // A step of the resolution's holds no pixels (ppi-history.ts).
      if (id !== undefined && id >= 0)
        out.push({ value: `step:${id}`, label: t(M.sourceStep, { label }) });
    });
  steps(history.undoSteps, history.undoIds);
  steps(history.redoSteps, history.redoIds);
  return out;
}

export interface HistoryReading {
  source: HistorySource;
  /** The source's name. */
  name: string;
  /** Why the brushes cannot paint, or null. */
  refusal: string | null;
  /** What the source could bring back; null when nothing differs. */
  region: EditRegion | null;
}

interface HistoryState {
  source: { handle: number } | null;
  layers: LayerStackInfo;
  history: LayerHistory | null;
  paintTools: { history: { source: HistorySource } };
}

/** The reading of `state()` as it is now. */
export function historyReader(
  state: () => HistoryState,
  engine: () => ImageEngine | null,
): () => HistoryReading {
  let key = "";
  let last: HistoryReading | null = null;
  const read = (s: HistoryState): HistoryReading => {
    const { source } = s.paintTools.history;
    const name =
      historySourceChoices(s.history).find((c) => c.value === source)?.label ??
      t(M.sourceGone);
    const no = (refusal: string): HistoryReading => ({
      source,
      name,
      refusal,
      region: null,
    });
    const layer = s.layers.layers[s.layers.active];
    const eng = engine();
    if (!s.source || !layer || !eng)
      return { source, name, refusal: null, region: null };
    if (s.layers.editTarget === "mask") return no(t(M.refusalMask));
    if (layer.kind !== "pixels")
      return no(t(M.refusalKind, { name: layer.name }));
    const locked = lockReason(s.layers, "pixels");
    if (locked) return no(locked);
    try {
      const region = eng.historyRegion(s.source.handle, source);
      return { source, name, refusal: null, region };
    } catch {
      return no(t(M.refusalGone));
    }
  };
  return () => {
    const s = state();
    const layer = s.layers.layers[s.layers.active];
    const next = JSON.stringify([
      s.source?.handle,
      s.paintTools.history.source,
      layer && [layer.id, layer.kind, layer.locked, layer.locks.all],
      s.layers.editTarget,
      s.history && [
        s.history.generation,
        s.history.undoIds,
        s.history.redoIds,
        s.history.snapshots.map((p) => [p.id, p.name]),
      ],
    ]);
    if (!last || next !== key) {
      key = next;
      last = read(s);
    }
    return last;
  };
}
