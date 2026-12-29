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

// Direct Layout 09.04 and 10.01 — the page the Page tool acts on, per
// editor, and the writes the tool and its bar share. The tool sets the
// target (taking the tool up identifies the selection's page, else the
// page in view; a click on a page arms that one) and the bar reads it:
// its size, its master and Insert after act on the same page the canvas
// highlights. While a number for it is being typed in the bar, `editing`
// tells the tool to keep that page highlighted. Keyed by the editor's
// client, like the artboard selection: one per editor, gone with it.

import { ARTBOARD_PRESETS } from "../artboards/model";

type Listener = () => void;

export interface PageToolState {
  /** The page the tool acts on, or null before it knows one. */
  target: string | null;
  /** A number for the target is being entered in the bar. */
  editing: boolean;
}

export interface PageToolStore {
  get(): PageToolState;
  set(patch: Partial<PageToolState>): void;
  subscribe(listener: Listener): () => void;
}

const stores = new WeakMap<object, PageToolStore>();

function createStore(): PageToolStore {
  let state: PageToolState = { target: null, editing: false };
  const listeners = new Set<Listener>();
  return {
    get: () => state,
    set(patch) {
      const next = { ...state, ...patch };
      if (next.target === state.target && next.editing === state.editing)
        return;
      state = next;
      for (const l of [...listeners]) l();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** The Page tool's state of the editor `client` belongs to. */
export function pageToolOf(client: object): PageToolStore {
  let s = stores.get(client);
  if (!s) {
    s = createStore();
    stores.set(client, s);
  }
  return s;
}

/** The shape of a `pages` collection item the Page tool reads. */
export interface PageToolSummary {
  selfId: string;
  index?: number;
  /** The folio ("7", "iv", "A-2"). */
  name?: string;
  sizePt: readonly [number, number] | number[];
  boundsPt?: readonly [number, number, number, number] | number[] | null;
  appliedMaster?: string | null;
}

/** A page's folio: its name, else its number. */
export function pageFolio(page: PageToolSummary, at: number): string {
  return page.name && page.name.trim() !== ""
    ? page.name
    : String(page.index ?? at + 1);
}

/** The one write Alt-click and the bar's Insert after send: a new page
 *  immediately after `pageId`, the same size (the engine clones it). */
export function insertPageAfterMutation(pageId: string) {
  return {
    op: "insertPage" as const,
    args: { afterPageId: pageId, masterId: null },
  };
}

/** The `resizePage` that makes `page` `w` × `h` pt, its top-left kept, or
 *  moved by `by` (a page's bounds need not start at 0, 0). */
export function resizePageMutation(
  page: PageToolSummary,
  w: number,
  h: number,
  by: readonly [number, number] = [0, 0],
) {
  const b = page.boundsPt;
  // Edges to 1/100 pt: a preset's size (A4's 595.28) survives as typed.
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const top = (b ? Number(b[0]) : 0) + by[1];
  const left = (b ? Number(b[1]) : 0) + by[0];
  return {
    op: "resizePage" as const,
    args: {
      pageId: page.selfId,
      bounds: [r2(top), r2(left), r2(top + h), r2(left + w)] as [
        number,
        number,
        number,
        number,
      ],
    },
  };
}

/** The paper sizes the Page tool offers (the artboards' print presets). */
export const PAGE_PRESETS = ARTBOARD_PRESETS.filter((p) =>
  ["a4", "a3", "a5", "letter", "legal", "tabloid"].includes(p.id),
);

/** The preset a `w` × `h` page is, in either orientation, or null. */
export function pagePresetOf(w: number, h: number): string | null {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
  const hit = PAGE_PRESETS.find(
    (p) => (near(p.w, w) && near(p.h, h)) || (near(p.w, h) && near(p.h, w)),
  );
  return hit?.id ?? null;
}

/** A preset's size in the page's orientation (a landscape page stays
 *  landscape). */
export function presetSize(
  id: string,
  w: number,
  h: number,
): [number, number] | null {
  const p = PAGE_PRESETS.find((x) => x.id === id);
  if (!p) return null;
  return w > h ? [p.h, p.w] : [p.w, p.h];
}
