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

import { describe, expect, test } from "bun:test";

import type { ElementGeometryItem } from "@paged-media/client";

import {
  findSelectedElementUnderPointer,
  isContextClick,
} from "../../src/ui/viewport-canvas/press-helpers";

const MAC = /Mac/.test(globalThis.navigator?.platform ?? "");

describe("a press with Control", () => {
  test("is the system's right-click on macOS only", () => {
    expect(isContextClick({ button: 0, ctrlKey: true })).toBe(MAC);
    expect(isContextClick({ button: 0, ctrlKey: false })).toBe(false);
    // The right button's own event is the context menu's already.
    expect(isContextClick({ button: 2, ctrlKey: true })).toBe(false);
  });
});

describe("a press on a selected thin item", () => {
  const line = {
    id: { kind: "graphicLine", id: "l" },
    pageId: "p",
    bounds: [100, 100, 100, 300],
    itemTransform: null,
  } as unknown as ElementGeometryItem;
  const at = (x: number, y: number, scale: number) =>
    findSelectedElementUnderPointer([line.id], [line], () => [x, y], scale);

  test("takes it from four screen pixels to either side, at any zoom", () => {
    expect(at(200, 103.9, 1)?.id).toEqual(line.id);
    expect(at(200, 104.1, 1)).toBeNull();
    expect(at(200, 101.9, 2)?.id).toEqual(line.id);
    expect(at(200, 102.1, 2)).toBeNull();
    expect(at(200, 115, 0.25)?.id).toEqual(line.id);
    // Along its length nothing is added.
    expect(at(302, 100, 1)).toBeNull();
  });
});
