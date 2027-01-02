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

// A file dragged from the desktop, which Playwright's mouse cannot carry: the
// drag events the browser sends, with the file in them.

import type { Page } from "@playwright/test";

/** The canvas column, which takes files. */
export const DROP_ZONE = "[data-cockpit-canvas]";

/** Drag a file over the canvas to `(x, y)`, optionally dropping it. */
export async function dragFile(
  page: Page,
  file: { name: string; type: string; bytes: number[] },
  at: { x: number; y: number },
  drop: boolean,
): Promise<void> {
  await page.evaluate(
    ({ file, at, drop, zone }) => {
      const target = document.querySelector(zone);
      if (!target) throw new Error("no drop zone");
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([new Uint8Array(file.bytes)], file.name, { type: file.type }),
      );
      const fire = (type: string) =>
        target.dispatchEvent(
          new DragEvent(type, {
            dataTransfer: transfer,
            bubbles: true,
            cancelable: true,
            clientX: at.x,
            clientY: at.y,
          }),
        );
      fire("dragenter");
      fire("dragover");
      if (drop) fire("drop");
    },
    { file, at, drop, zone: DROP_ZONE },
  );
}
