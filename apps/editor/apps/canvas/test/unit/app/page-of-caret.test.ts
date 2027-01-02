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

// The page one writes on (editor ADR 1267): the caret's while it shows.

import { expect, test } from "bun:test";

import type { Camera } from "@paged-media/client";

import { pageOfVisibleCaret } from "../../../src/app/integration/use-active-page";

type Handle = Parameters<typeof pageOfVisibleCaret>[1];

test("the caret's page is the current one while the caret is in the window", () => {
  const handle = {
    pageIds: ["p1", "p2"],
    pageSizesPt: [
      [600, 800],
      [600, 800],
    ],
    pageOriginsPt: [
      [0, 0],
      [0, 824],
    ],
  } as unknown as Handle;
  const camera: Camera = { scale: 1, tx: 0, ty: -400, rotation: 0 };
  const page = (pageId: string, topPt: number) =>
    pageOfVisibleCaret(
      { pageId, xPt: 72, topPt } as never,
      handle,
      camera,
      [600, 600],
    );
  // Page two's first line, with page one in the rest of the window.
  expect(page("p2", 72)).toBe("p2");
  expect(page("p1", 500)).toBe("p1");
  // Scrolled away from it.
  expect(page("p1", 72)).toBeNull();
  expect(page("p2", 700)).toBeNull();
  expect(page("gone", 72)).toBeNull();
  expect(pageOfVisibleCaret(null, handle, camera, [600, 600])).toBeNull();
});
