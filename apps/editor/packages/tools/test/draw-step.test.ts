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

// The name of a drawing tool's undo step (draw-step.ts; engine ADR 1030,
// amendment): the shape, not "Multiple changes".

import { describe, expect, it } from "bun:test";

import type { Mutation } from "@paged-media/client";

import { drawStep } from "../src/draw-step";

const op = (name: string, args: unknown = {}) =>
  ({ op: name, args }) as Mutation;
const group = (ops: Mutation[], label?: string) =>
  ({
    op: "batch",
    args: { ops, ...(label !== undefined ? { label } : {}) },
  }) as Mutation;
const paint = op("setElementProperty", { path: "frameStrokeColor" });
const labelOf = (m: Mutation) => (m.args as { label?: string }).label;

describe("drawStep", () => {
  it("names a shape and its paint after the shape", () => {
    for (const [insert, name] of [
      ["insertFrame", "Draw rectangle"],
      ["insertOval", "Draw ellipse"],
      ["insertLine", "Draw line"],
      ["insertPath", "Draw path"],
    ] as const) {
      const step = drawStep(group([op(insert), paint]));
      expect(step).toEqual(group([op(insert), paint], name));
      // A document with its own defaults leaves the insert alone.
      expect(drawStep(op(insert))).toEqual(group([op(insert)], name));
    }
  });

  it("tells a polygon from a path by its sides", () => {
    const sides = op("setElementProperty", { path: "frameShapeSides" });
    expect(labelOf(drawStep(group([op("insertPath"), sides, paint])))).toBe(
      "Draw polygon",
    );
  });

  it("leaves a named group and a write that draws nothing as they are", () => {
    const named = group([op("insertPath")], "Insert star");
    expect(drawStep(named)).toBe(named);
    const text = op("insertTextFrame");
    expect(drawStep(text)).toBe(text);
  });
});
