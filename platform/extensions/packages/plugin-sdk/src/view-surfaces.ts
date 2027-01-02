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

import type {
  ContributionSurface,
  Disposable,
  PagedEditor,
  ViewSurface,
} from "@paged-media/plugin-api";

const none: ViewSurface = {
  opened: Promise.resolve("engine"),
  draw: () => Promise.resolve(false),
  retry: () => Promise.resolve(false),
  dispose: () => {},
};

/** `store` keeps a surface with the bundle's other disposables. */
export function createViewSurfaces(
  requireDeclared: (door: string, hint: string) => void,
  editor: () => Pick<PagedEditor, "viewSurfaces">,
  store: { add(surface: Disposable): unknown },
): Pick<ContributionSurface, "viewSurface"> {
  return {
    viewSurface(canvas, options) {
      requireDeclared(
        "contribute.viewSurface",
        'capabilities.rendering must include "viewSurface"',
      );
      const surface = editor().viewSurfaces?.open(canvas, options) ?? none;
      store.add(surface);
      return surface;
    },
  };
}
