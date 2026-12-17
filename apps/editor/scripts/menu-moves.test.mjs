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

// A moved menu row leaves its old `menu:` id through a deprecation, filed
// from the route's `formerPaths` (scripts/surface/menu-moves.mjs, editor
// ADR 1248), never by hand.

import { describe, expect, test } from "bun:test";

import {
  deprecationWindow,
  movedMenuDeprecations,
} from "./surface/menu-moves.mjs";

const items = [
  { kind: "menu", id: "Layout/Go to page…", formerPaths: ["Edit/Go to page…"] },
  { kind: "menu", id: "Edit/Cut" },
  { kind: "command", id: "paged.edit.goTo" },
];

describe("movedMenuDeprecations", () => {
  test("a lost menu id a live route names as a former path becomes a deprecation", () => {
    expect(
      movedMenuDeprecations(["menu:Edit/Go to page…"], items, "0.91.0-dev"),
    ).toEqual({
      entries: [
        {
          id: "menu:Edit/Go to page…",
          replacement: "menu:Layout/Go to page…",
          deprecatedIn: "0.91.0",
          removeIn: "0.93.0",
        },
      ],
      unexplained: [],
    });
  });

  test("an id no route claims, or two routes claim, or not a menu id, stays unexplained", () => {
    const twice = [
      ...items,
      {
        kind: "menu",
        id: "View/Go to page…",
        formerPaths: ["Edit/Go to page…"],
      },
    ];
    expect(
      movedMenuDeprecations(
        ["menu:Edit/Gone", "menu:Edit/Go to page…", "command:paged.gone"],
        twice,
        "0.91.0",
      ),
    ).toEqual({
      entries: [],
      unexplained: [
        "menu:Edit/Gone",
        "menu:Edit/Go to page…",
        "command:paged.gone",
      ],
    });
  });
});

describe("deprecationWindow", () => {
  test("two minor releases from the release the tree builds", () => {
    expect(deprecationWindow("0.90.0-dev")).toEqual({
      deprecatedIn: "0.90.0",
      removeIn: "0.92.0",
    });
    expect(deprecationWindow("1.4.2")).toEqual({
      deprecatedIn: "1.4.0",
      removeIn: "1.6.0",
    });
    expect(() => deprecationWindow("next")).toThrow();
  });
});
