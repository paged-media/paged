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
// The symbols an older version kept in a library of its own, and drew again
// as items for every instance, become the document's when it opens (draw ADR
// 365): once, in one undo step, as part of opening. What the conversion does
// is the engine's own test (`paged-canvas`, `tests/it/symbol_ops.rs`).
// [plugin-draw.symbols]

import { afterAll, beforeAll, expect, it } from "bun:test";

import type { ElementId, Mutation } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  drawBundle,
  installOlderDrawConversion,
  readEngineSymbols,
} from "../../src";
import { packageWithSpread } from "../fixtures/build-idml";
import { poly, squareItem } from "../panels/panel-document";
import { openHost } from "./host";

const KEY = "x-paged:media.paged.draw";
const corner = (x: number, y: number) => ({ anchor: [x, y] });

/** The 40 pt square "a", and "b" drawn from it as its instance. */
const LIBRARY = {
  v: 1,
  symbols: [
    {
      id: "sym-1",
      name: "Tile",
      registration: "center",
      origin: [70, 70],
      pieces: [
        {
          table: {
            anchors: [
              corner(-20, -20),
              corner(20, -20),
              corner(20, 20),
              corner(-20, 20),
            ],
            subpathStarts: [0],
          },
          paint: { fill: "Color/Black", stroke: null, weight: null },
        },
      ],
    },
  ],
};
const label = (data: object) => JSON.stringify({ v: 1, data });
const caller = "media.paged.draw";

let h: HeadlessHost;
beforeAll(async () => {
  h = await openHost();
  h.loadBundle(drawBundle);
  await h.load(
    packageWithSpread(
      squareItem("a", 50, 50, 40) + squareItem("b", 280, 180, 40),
    ),
  );
});
afterAll(() => h?.dispose());

const there = async (id: ElementId) =>
  (await h.host.document.elementGeometry([id])).length;

it("symbols drawn as items become the document's, once, in one undo step", async () => {
  const inline = JSON.stringify(LIBRARY);
  const recipes = { symbols: { h: "0", inline } };
  const link = { symbol: "sym-1", instance: "si-1", piece: 0 };
  const older: Mutation[] = [
    {
      op: "setDocumentMetadata",
      args: { key: KEY, value: label({ recipes }), caller },
    },
    {
      op: "setPluginMetadata",
      args: {
        elementId: poly("b"),
        key: KEY,
        value: label({ symbolInstance: { ...link, origin: [300, 200] } }),
        caller,
      },
    },
  ];
  await h.host.document.mutate({ op: "batch", args: { ops: older } });
  const before = (await h.host.document.undoLog()).undoLen;
  const steps = async () => (await h.host.document.undoLog()).undoLen - before;

  for (let i = 0; i < 2; i++) {
    const conversion = installOlderDrawConversion(h.host);
    await conversion.idle();
    conversion.dispose();
    expect(await steps()).toBe(1);
  }
  const rows = await readEngineSymbols(h.host);
  expect(rows.map((r) => [r.id, r.name])).toEqual([["sym-1", "Tile"]]);
  expect(rows[0]!.instances).toHaveLength(1);
  expect([await there(poly("a")), await there(poly("b"))]).toEqual([1, 0]);

  await h.host.document.undo();
  expect(await readEngineSymbols(h.host)).toEqual([]);
  expect(await there(poly("b"))).toBe(1);
});
