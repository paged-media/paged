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

// A PDF of a bundle's own pages without an editor (`host.contribute.viewPdf`,
// engine ADR 1586): the engine in this process writes it, page by page, as it
// does in the editor's worker.

import type {
  PagedEditor,
  ViewPdfFile,
  ViewPdfWriter,
} from "@paged-media/plugin-api";

/** The engine's doors for it. Optional so that a structural fake need not
 *  carry them. */
export interface ViewPdfWorker {
  beginViewPdf?(title?: string): void;
  /** False, and no page, when the scene shows what is not here. */
  addViewPdfPage?(scene: Uint8Array, anyway: boolean): boolean;
  viewPdfPicturesWanted?(): string[];
  setViewPdfPicture?(key: string, bytes: Uint8Array): boolean;
  finishViewPdf?(): object;
  cancelViewPdf?(): void;
}

/** What the headless editor writes it with. A stand-in face is one the host
 *  has registered (`HeadlessHost.registerFonts`): none is fetched, and the
 *  file says which faces are missing. */
export function viewPdfWriter(
  worker: ViewPdfWorker,
): Pick<PagedEditor, "viewSurfaces"> {
  const { beginViewPdf, addViewPdfPage, finishViewPdf } = worker;
  if (!beginViewPdf || !addViewPdfPage || !finishViewPdf) return {};
  /** The engine writes one at a time: another ends the one before. */
  let current: object | null = null;

  const pdf = ({
    title,
    picture,
  }: {
    title?: string;
    picture?(key: string): Uint8Array | null;
  }): ViewPdfWriter => {
    let pages = 0;
    const own = {};
    const open = () => {
      if (current !== own)
        throw new Error("this PDF is not under way any more");
    };
    beginViewPdf.call(worker, title);
    current = own;
    return {
      async add(scene) {
        open();
        if (!addViewPdfPage.call(worker, scene, false)) {
          for (const key of worker.viewPdfPicturesWanted?.() ?? []) {
            const bytes = picture?.(key);
            if (bytes) worker.setViewPdfPicture?.(key, bytes);
          }
          addViewPdfPage.call(worker, scene, true);
        }
        pages += 1;
        return pages;
      },
      async finish() {
        open();
        current = null;
        return finishViewPdf.call(worker) as ViewPdfFile;
      },
      dispose() {
        if (current !== own) return;
        current = null;
        worker.cancelViewPdf?.();
      },
    };
  };
  return { viewSurfaces: { pdf } };
}
