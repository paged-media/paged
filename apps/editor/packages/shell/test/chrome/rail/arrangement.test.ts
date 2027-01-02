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

// The rail's arrangement (chrome/rail/arrangement.ts, editor ADR 1255): the
// stored preference, the slots a pinned or short rail draws, a slot's face
// and a family's card (chrome/rail/family-card.ts).

import { describe, expect, test } from "bun:test";

import {
  arrangeRail,
  familyNamer,
  familyToolsOf,
  pinnedToolOf,
  pinSlotOf,
  railFaceOf,
  railPrefsOf,
  toolPin,
} from "../../../src/chrome/rail/arrangement";
import {
  familyCardOf,
  railInventory,
} from "../../../src/chrome/rail/family-card";
import type { SlotModel } from "../../../src/chrome/rail/model";
import type { ToolContribution } from "../../../src/registries/tool";

function tool(
  id: string,
  group: string,
  extra: Partial<ToolContribution> = {},
): ToolContribution {
  return { id, title: id, icon: "none", group, section: "selection", ...extra };
}

function slot(...members: ToolContribution[]): SlotModel {
  return {
    group: members[0]!.group,
    members,
    defaultTool: members.find((m) => m.isGroupDefault) ?? members[0]!,
  };
}

const groups = (a: { slots: SlotModel[] }) => a.slots.map((s) => s.group);
const all = () => true;

describe("railPrefsOf", () => {
  test("keeps what it knows and reads a malformed field as unset", () => {
    expect(
      railPrefsOf({ layout: "expanded", pins: ["select", 3], opensWith: "x" }),
    ).toEqual({ layout: "expanded" });
    expect(railPrefsOf({ pins: ["select", "type"] })).toEqual({
      pins: ["select", "type"],
    });
    expect(railPrefsOf("garbage")).toEqual({});
  });
});

describe("arrangeRail", () => {
  const slots = ["select", "type", "frame", "shape", "measure"].map((g) =>
    slot(tool(g, g)),
  );

  test("every slot without pins; the pins in their order, then the tool in hand as a temporary slot", () => {
    expect(groups(arrangeRail({ slots }))).toEqual([
      "select",
      "type",
      "frame",
      "shape",
      "measure",
    ]);
    const pinned = arrangeRail({
      slots,
      pins: ["type", "select"],
      active: "measure",
    });
    expect(groups(pinned)).toEqual(["type", "select", "measure"]);
    expect(pinned.temporary).toBe("measure");
    expect(
      arrangeRail({ slots, pins: ["type", "select"], active: "type" })
        .temporary,
    ).toBeNull();
  });

  test("a short rail keeps Selection and the tool in hand, then the rest in order, and counts what it left out", () => {
    const short = arrangeRail({ slots, active: "shape", capacity: 3 });
    expect(groups(short)).toEqual(["select", "type", "shape"]);
    expect(short.hidden).toBe(2);
    expect(
      groups(arrangeRail({ slots, active: "shape", capacity: 2 })),
    ).toEqual(["select", "shape"]);
  });

  test("inside a context a short rail keeps Direct Selection and the context's own tools before the rest; the pins are the user's", () => {
    const rail = ["select", "directSelect", "type", "shape", "brush", "heal"];
    const inside = {
      slots: rail.map((g) => slot(tool(g, g))),
      active: "select",
      own: new Set(["brush", "heal"]),
    };
    expect(groups(arrangeRail({ ...inside, capacity: 4 }))).toEqual([
      "select",
      "directSelect",
      "brush",
      "heal",
    ]);
    expect(groups(arrangeRail({ ...inside, capacity: 5 }))).toEqual([
      "select",
      "directSelect",
      "type",
      "brush",
      "heal",
    ]);
    expect(
      groups(
        arrangeRail({
          ...inside,
          pins: ["select", "type", "heal"],
          capacity: 2,
        }),
      ),
    ).toEqual(["select", "type"]);
  });

  test("a tool pinned alone is a slot of its own beside its family's, stands for its family when in hand, and a short rail keeps it (Direct Layout 10.10)", () => {
    const liquify = slot(
      tool("warp", "liquify", { isGroupDefault: true }),
      tool("twirl", "liquify"),
      tool("wrinkle", "liquify"),
    );
    const rail = [...slots, liquify];
    expect(pinnedToolOf(toolPin("twirl"))).toBe("twirl");
    expect(pinnedToolOf("liquify")).toBeNull();
    const alone = pinSlotOf(toolPin("twirl"), rail)!;
    expect(alone.group).toBe(toolPin("twirl"));
    expect(alone.members.map((m) => m.id)).toEqual(["twirl"]);
    expect(alone.defaultTool.id).toBe("twirl");
    expect(pinSlotOf(toolPin("gone"), rail)).toBeUndefined();

    // Twirl in hand: its own pin stands for the family, no temporary slot.
    const pinned = arrangeRail({
      slots: rail,
      pins: ["select", toolPin("twirl")],
      active: "liquify",
      activeTool: "twirl",
    });
    expect(groups(pinned)).toEqual(["select", toolPin("twirl")]);
    expect(pinned.temporary).toBeNull();
    // Wrinkle in hand: the family's slot joins for now.
    const other = arrangeRail({
      slots: rail,
      pins: ["select", toolPin("twirl")],
      active: "liquify",
      activeTool: "wrinkle",
    });
    expect(groups(other)).toEqual(["select", toolPin("twirl"), "liquify"]);
    expect(other.temporary).toBe("liquify");
    // A short rail keeps Selection and the tool in hand's own pin.
    expect(
      groups(
        arrangeRail({
          slots: rail,
          pins: ["type", "frame", toolPin("twirl"), "select"],
          active: "liquify",
          activeTool: "twirl",
          capacity: 2,
        }),
      ),
    ).toEqual([toolPin("twirl"), "select"]);
  });
});

describe("railFaceOf", () => {
  const rect = tool("rect", "frame", { isGroupDefault: true });
  const ellipse = tool("ellipse", "frame");
  const planned = tool("planned", "frame", { status: "planned" });
  const frame = slot(rect, ellipse, planned);

  test("the last used, the default when chosen, never a tool the user cannot use", () => {
    expect(railFaceOf(frame, { lastUsed: "ellipse", usable: all }).id).toBe(
      "ellipse",
    );
    expect(
      railFaceOf(frame, {
        lastUsed: "ellipse",
        usable: all,
        opensWith: "default",
      }).id,
    ).toBe("rect");
    expect(
      railFaceOf(frame, {
        lastUsed: "ellipse",
        usable: (t) => t.id !== "ellipse",
      }).id,
    ).toBe("rect");
    expect(railFaceOf(frame, { lastUsed: "planned", usable: all }).id).toBe(
      "rect",
    );
    expect(railFaceOf(frame, { usable: (t) => t.id !== "rect" }).id).toBe(
      "ellipse",
    );
  });
});

describe("familyCardOf", () => {
  const scissors = tool("scissors", "scissors", {
    family: "Core · Transform and cut",
    subsection: "Cut a path",
  });
  const rotate = tool("rotate", "transform", {
    family: "Core · Transform and cut",
    familyHint: "The pivot stays visible.",
  });
  const knife = tool("knife", "scissors", {
    family: "Draw · Regions and cuts",
  });
  const reshape = tool("reshape", "transform");
  const transform = slot(rotate, reshape);
  const cut = slot(scissors, knife);
  const tools = [rotate, reshape, scissors, knife];

  test("the family across its slots by sub-section, a slot's other families apart, the note; a tool without a family joins its slot's", () => {
    const familyOf = familyNamer([transform, cut]);
    expect(familyOf(reshape)).toBe("Core · Transform and cut");
    const card = familyCardOf(cut, scissors, tools, familyOf, all);
    expect(card.family).toBe("Core · Transform and cut");
    expect(
      card.sections.map((s) => [s.title, s.tools.map((t) => t.id)]),
    ).toEqual([
      [null, ["rotate", "reshape"]],
      ["Cut a path", ["scissors"]],
    ]);
    expect(card.others).toEqual([
      { family: "Draw · Regions and cuts", tools: [knife] },
    ]);
    expect(card.hint).toBe("The pivot stays visible.");
    expect(card.count).toBe(3);
    // What the rail reads as it draws (a slot with more than one has a
    // flyout): the card's tools, not yet arranged.
    const listed = familyToolsOf(cut, scissors, tools, familyOf, all);
    expect(listed.family).toBe(card.family);
    expect(listed.members.map((t) => t.id)).toEqual([
      "rotate",
      "reshape",
      "scissors",
    ]);
    expect(listed.others).toEqual([knife]);
  });

  test("the inventory lists each family once and the planned tools apart", () => {
    const gap = tool("gap", "scissors", { status: "planned" });
    const inv = railInventory(
      [transform, slot(scissors, knife, gap)],
      [...tools, gap],
      all,
    );
    expect(inv.families.map((f) => f.family)).toEqual([
      "Core · Transform and cut",
      "Draw · Regions and cuts",
    ]);
    expect(inv.planned.map((t) => t.id)).toEqual(["gap"]);
  });
});

describe("a slot with a tool that does not run here", () => {
  const off = tool("move", "move", {
    isGroupDefault: true,
    unavailable: "Needs WebGPU",
  });

  test("shows one that runs, and the first where none does", () => {
    const face = (of: SlotModel, lastUsed?: string) =>
      railFaceOf(of, { lastUsed, usable: all }).id;
    const both = slot(off, tool("ruler", "move"));
    expect([face(both), face(both, "move"), face(slot(off))]).toEqual([
      "ruler",
      "ruler",
      "move",
    ]);
  });
});
