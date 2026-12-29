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

import type {
  SessionDiagnostics,
  SessionPagesLayout,
  SessionRaster,
  ViewerSessionLike,
} from "../src/session.js";

export interface PresentCall {
  zoom: number;
  scrollX: number;
  scrollY: number;
  dpr: number;
  onlyPage: number | null | undefined;
}

const OK: SessionDiagnostics = { ok: true, messages: [] };

/** Three US-letter pages, 24pt gap — mirrors the wasm layout. */
export function letterLayout(pages = 3): SessionPagesLayout {
  const out: SessionPagesLayout = { gapPt: 24, pages: [] };
  let y = 0;
  for (let i = 0; i < pages; i++) {
    out.pages.push({ index: i, yPt: y, widthPt: 612, heightPt: 792 });
    y += 792 + 24;
  }
  return out;
}

export class FakeSession implements ViewerSessionLike {
  presents: PresentCall[] = [];
  loads = 0;
  pageSets: number[] = [];
  freed = false;
  /** Calls made on the session after `free()`. */
  callsAfterFree: string[] = [];
  /** When set, `render_to_canvas_main` waits for this before it settles. */
  bindGate: Promise<void> | null = null;
  thumbnails: Array<{ index: number; width: number }> = [];
  layout: SessionPagesLayout;
  loadResult: SessionDiagnostics = OK;
  bindResult: SessionDiagnostics = OK;
  /** Presents that report a lost GPU device before presents work again. */
  lostPresents = 0;
  /** What `recoverGpu` resolves to; `recoveries` counts the calls. */
  recoverResult = true;
  recoveries = 0;

  constructor(layout: SessionPagesLayout = letterLayout()) {
    this.layout = layout;
  }

  load(): SessionDiagnostics {
    if (this.freed) this.callsAfterFree.push("load");
    this.loads += 1;
    return this.loadResult;
  }

  fonts: string[] = [];
  register_font(family: string): void {
    this.fonts.push(family);
  }

  profiles: string[] = [];
  register_color_profile(name: string): void {
    this.profiles.push(name);
  }

  page_count(): number {
    return this.layout.pages.length;
  }

  set_page(index: number): void {
    if (this.freed) this.callsAfterFree.push("set_page");
    this.pageSets.push(index);
  }

  /** What `set_page_arrangement` was last told. */
  spreads: boolean | null = null;
  set_page_arrangement(spreads: boolean): void {
    this.spreads = spreads;
  }

  /** With spreads: page 1 right of the spine, then pairs, as the wasm's. */
  page_layout(): SessionPagesLayout {
    if (!this.spreads) return this.layout;
    const { gapPt, pages } = this.layout;
    return {
      gapPt,
      pages: pages.map((p) => ({
        ...p,
        xPt: p.index % 2 === 1 ? -p.widthPt : 0,
        yPt: Math.ceil(p.index / 2) * (p.heightPt + gapPt),
      })),
    };
  }

  present(
    zoom: number,
    scrollX: number,
    scrollY: number,
    dpr: number,
    onlyPage?: number | null,
  ): SessionDiagnostics {
    this.presents.push({ zoom, scrollX, scrollY, dpr, onlyPage });
    if (this.lostPresents > 0) {
      this.lostPresents -= 1;
      return {
        ok: false,
        messages: [
          {
            severity: "error",
            code: "gpu_lost",
            message: "GPU device lost: Unknown",
          },
        ],
      };
    }
    return OK;
  }

  recoverGpu(): Promise<boolean> {
    this.recoveries += 1;
    return Promise.resolve(this.recoverResult);
  }

  binds = 0;
  render_to_canvas_main(): Promise<SessionDiagnostics> {
    this.binds += 1;
    if (this.bindGate) return this.bindGate.then(() => this.bindResult);
    return Promise.resolve(this.bindResult);
  }

  render_page_to_bytes(
    index: number,
    targetWidthPx: number,
  ): Promise<SessionRaster> {
    this.thumbnails.push({ index, width: targetWidthPx });
    const height = Math.ceil((792 / 612) * targetWidthPx);
    return Promise.resolve({
      width: targetWidthPx,
      height,
      rgba: new Uint8Array(targetWidthPx * height * 4),
    });
  }

  resizes: Array<{ width: number; height: number; dpr: number }> = [];
  resize(width: number, height: number, dpr: number): void {
    this.resizes.push({ width, height, dpr });
  }

  free(): void {
    this.freed = true;
  }
}

/** A 800×600 CSS-px canvas stub — enough surface for the viewer. */
export function fakeCanvas(): HTMLCanvasElement {
  const listeners = new Map<string, Set<EventListener>>();
  const canvas = {
    style: { touchAction: "" },
    width: 800,
    height: 600,
    clientWidth: 800,
    clientHeight: 600,
    addEventListener(type: string, fn: EventListener) {
      let set = listeners.get(type);
      if (!set) listeners.set(type, (set = new Set()));
      set.add(fn);
    },
    removeEventListener(type: string, fn: EventListener) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event: Event): boolean {
      for (const fn of listeners.get(event.type) ?? []) fn(event);
      return true;
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 800, height: 600 } as DOMRect;
    },
    hasAttribute() {
      return true;
    },
    setAttribute() {},
    listenerCount(type: string): number {
      return listeners.get(type)?.size ?? 0;
    },
  };
  return canvas as unknown as HTMLCanvasElement;
}

/** Synchronous frame scheduler for deterministic tests. */
export function syncSchedule(frame: () => void): void {
  frame();
}
