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

// Object ▸ Delete names how many objects it deletes (the Direct Layout
// brief's 08.04): "Delete 3 objects", and plain Delete for one.

import { describe, expect, test } from "bun:test";

import {
  OBJECT_MENU_ITEMS,
  deleteLabel,
} from "../../../src/commands/object/menu";

const selecting = (n: number) => ({
  selection: {
    elementSelection: Array.from({ length: n }, (_, i) => ({
      kind: "rectangle",
      id: `r${i}`,
    })),
  },
});

describe("Object ▸ Delete names the count (08.04)", () => {
  test("more than one object: the count; one or none: the row's own word", () => {
    expect(deleteLabel(selecting(3))).toBe("Delete 3 objects");
    expect(deleteLabel(selecting(2))).toBe("Delete 2 objects");
    expect(deleteLabel(selecting(1))).toBeNull();
    expect(deleteLabel(selecting(0))).toBeNull();
    expect(deleteLabel(null)).toBeNull();
  });

  test("the Object menu's Delete row reads its label from the selection", () => {
    const row = OBJECT_MENU_ITEMS.find(
      (r) => r.command === "paged.object.delete",
    );
    expect(row?.labelFor).toBe(deleteLabel);
  });
});
