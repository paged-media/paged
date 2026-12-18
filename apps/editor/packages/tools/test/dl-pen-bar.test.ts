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

// Direct Layout 09.39 (editor ADR 1255): the Pen's bar, over the fake
// editor and the gesture DSL — while a page path is drawn the bar counts
// its points and says what Enter, a click on the first point and Escape
// will do; the readouts clear when the run ends.

import { describe, expect, it } from "bun:test";

import type { ToolSettings } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import { BUILT_IN_TOOLS } from "../src/built-in-tools";
import {
  createPenHandler,
  PEN_OPTION_FIELDS,
  PEN_TOOL_ID,
} from "../src/handlers/pen-tool";
import { harness, leaves, ops } from "./support";

const settingsOf = (fake: ReturnType<typeof harness>["fake"]) =>
  (
    fake.shell as unknown as {
      toolSettings: { get(toolId: string): ToolSettings };
    }
  ).toolSettings;

// Points clear of the page's snap targets and of each other's lines.
const POINTS: [number, number][] = [
  [100, 100],
  [220, 160],
  [150, 260],
  [310, 230],
  [260, 330],
];

describe("DL-09.39 — Pen: the points so far, and what Enter, the first point and Escape do", () => {
  it("DL-09.39 — the Pen's options are its four readouts", () => {
    const spec = BUILT_IN_TOOLS.find((t) => t.id === PEN_TOOL_ID)!.options!;
    expect(spec.fields).toBe(PEN_OPTION_FIELDS);
    expect(spec.fields.map((f) => [f.key, f.label, f.readout])).toEqual([
      ["path", "Page path", true],
      ["enter", "Enter", true],
      ["firstPoint", "First point", true],
      ["escape", "Escape", true],
    ]);
  });

  it("DL-09.39 — five anchors and Enter: the bar counts them, the path is open; a second draft cancelled adds nothing @level:gesture", async () => {
    covers("tool:paged.tool.pen");
    const { fake, g } = harness();
    const bar = () => settingsOf(fake).get(PEN_TOOL_ID);
    const pen = g.tool(createPenHandler);
    await pen.click(POINTS[0]!).settle();
    expect(bar()).toEqual({
      path: "1 point",
      enter: "Discard",
      firstPoint: "—",
      escape: "Cancel",
    });
    for (const p of POINTS.slice(1)) await pen.click(p).settle();
    expect(bar()).toEqual({
      path: "5 points",
      enter: "Finish open",
      firstPoint: "Close path",
      escape: "Cancel",
    });

    await pen.key("Enter").settle();
    const inserted = leaves(fake).filter((m) => m.op === "insertPath");
    expect(inserted).toHaveLength(1);
    const args = inserted[0]!.args as { open: boolean; anchors: unknown[] };
    expect(args.open).toBe(true);
    expect(args.anchors).toHaveLength(5);
    expect(bar()).toEqual({});

    // A second draft, cancelled: no object, and the bar is clear again.
    await pen.click([400, 120]).settle().click([460, 200]).settle();
    expect(bar().path).toBe("2 points");
    await pen.key("Escape").settle();
    expect(ops(fake).filter((op) => op === "insertPath")).toHaveLength(1);
    expect(bar()).toEqual({});
  });
});
