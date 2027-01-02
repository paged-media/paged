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

// `contribute.viewSurface` (engine ADR 1584): the door passes the canvas to
// the editor's engine. A host without one answers as an engine that draws no
// such surface, so a bundle has one path to say so to its user.
// `contribute.viewPdf` (engine ADR 1586) does the same for the frames printed.

import type {
  ContributionSurface,
  Disposable,
  PagedEditor,
  ViewPdfWriter,
  ViewSurface,
} from "@paged-media/plugin-api";

const none: ViewSurface = {
  opened: Promise.resolve("engine"),
  draw: () => Promise.resolve(false),
  retry: () => Promise.resolve(false),
  dispose: () => {},
};

const refused = () => Promise.reject(new Error("this host writes no PDF"));
const noPdf: ViewPdfWriter = {
  add: refused,
  finish: refused,
  dispose: () => {},
};

/** `store` keeps a surface with the bundle's other disposables. */
export function createViewSurfaces(
  requireDeclared: (door: string, hint: string) => void,
  editor: () => Pick<PagedEditor, "viewSurfaces">,
  store: { add(surface: Disposable): unknown },
): Pick<ContributionSurface, "viewPdf" | "viewSurface"> {
  return {
    viewPdf(options = {}) {
      requireDeclared(
        "contribute.viewPdf",
        'capabilities.rendering must include "viewSurface"',
      );
      const pdf = editor().viewSurfaces?.pdf?.(options) ?? noPdf;
      store.add(pdf);
      return pdf;
    },
    viewSurface(canvas, options) {
      requireDeclared(
        "contribute.viewSurface",
        'capabilities.rendering must include "viewSurface"',
      );
      const surface = editor().viewSurfaces?.open?.(canvas, options) ?? none;
      store.add(surface);
      return surface;
    },
  };
}
