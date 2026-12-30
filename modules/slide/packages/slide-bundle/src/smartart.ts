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

// The SmartArt text pane (slide W4). A diagram imports as the drawing
// PowerPoint laid out (its shapes, slide-resolve), and the importer labels
// it with its data model's text outline and each drawing shape with the
// points it shows (`smartart`, `dgm`). The pane lists the points by their
// level; an edit writes the point's new text into every shape that shows
// it, in one undo step, keeping the formatting of the text it replaces
// (engine ADR 1580).
// Export writes the text back to the diagram's data and drawing parts
// (pptx-export `smartart`). There is no layout engine: points are edited,
// not added or removed, and the shapes keep their size.

import type {
  BundleHost,
  Disposable,
  ElementId,
} from "@paged-media/plugin-api";
import { fromElementId } from "@paged-media/plugin-sdk";

import type { DeckModel } from "./model.js";

/** The SmartArt text pane. */
export const SMARTART_PANEL_ID = "media.paged.slide.panel.smartart";

export interface SmartArtPoint {
  /** The data point's `modelId`. */
  id: string;
  /** 0 for a top-level point. */
  depth: number;
  /** Its text now, paragraphs joined with `\n`. */
  text: string;
  /** A shape of the drawing shows it (one that none shows cannot be
   *  edited: there is no layout engine to add its shape). */
  shown: boolean;
  /** The address of the shape that shows it. */
  shape?: string;
}

export interface SmartArt {
  /** The address of the diagram, or of an item in it. */
  diagram: string;
  points: SmartArtPoint[];
}

/** The diagram the selection is in, kept current as the selection and the
 *  document change (the text pane's model). It listens only while the pane
 *  does: a document change re-reads the scene tree. */
export class SmartArtStore implements Disposable {
  private art: SmartArt | null = null;
  private listeners = new Set<() => void>();
  private subs: Disposable[] = [];
  private seq = 0;
  private selected: readonly ElementId[] | null = null;

  constructor(
    private readonly host: BundleHost,
    private readonly model: DeckModel,
  ) {}

  current(): SmartArt | null {
    return this.art;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    if (this.subs.length === 0) {
      const again = () => void this.refresh();
      // The listener is handed the new selection (the host's own read may
      // still answer the old one while it notifies).
      this.subs.push(
        this.host.selection.onDidChange((ids) => void this.refresh(ids)),
      );
      this.subs.push(this.host.document.onDidChange(again));
      // Another document: its own selection, and its own diagram.
      this.subs.push(
        this.host.document.onDidOpen(() => {
          this.selected = null;
          this.art = null;
          again();
        }),
      );
      again();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0)
        for (const s of this.subs.splice(0)) s.dispose();
    };
  }

  async refresh(selection?: readonly ElementId[]): Promise<void> {
    const n = ++this.seq;
    if (selection) this.selected = selection;
    let next: SmartArt | null = null;
    try {
      const id = (this.selected ?? this.host.selection.get())[0];
      if (id) {
        const diagram = fromElementId(id);
        type Points = { points: SmartArtPoint[] };
        const args = { diagram };
        const found = await this.model.run<Points>("smartArtPoints", args);
        next = { diagram, points: found.points };
      }
    } catch {
      next = null;
    }
    if (n !== this.seq) return;
    this.art = next;
    for (const l of this.listeners) l();
  }

  async setText(pointId: string, text: string): Promise<boolean> {
    if (!this.art) return false;
    const { diagram } = this.art;
    const out = await this.model.attempt<{ applied: boolean }>(
      "setSmartArtText",
      { diagram, point: pointId, text },
    );
    await this.refresh();
    return out?.applied ?? false;
  }

  dispose(): void {
    for (const s of this.subs.splice(0)) s.dispose();
    this.listeners.clear();
  }
}
