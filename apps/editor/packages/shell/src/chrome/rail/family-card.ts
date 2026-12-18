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

// A family's card (editor ADR 1255, the brief's ch10): the tools a slot's
// card lists (arrangement.ts, `familyToolsOf`) by sub-section, the slot's
// tools of other families under their family's name, and the family's
// note; and the All tools inventory (10.06), every family as a card. Pure:
// no React. Loaded with a slot's flyout (SlotFlyout.tsx) and All tools,
// not with the rail.

import type { ToolContribution } from "../../registries/tool";
import { familyNamer, familyToolsOf } from "./arrangement";
import { isPlanned, type SlotModel } from "./model";

export interface FamilySection {
  /** The sub-section's heading; null for the card's first, unnamed one. */
  title: string | null;
  tools: ToolContribution[];
}

export interface FamilyCard {
  family: string;
  /** The family's tools, by sub-section, in rail order. */
  sections: FamilySection[];
  /** Tools of the slot that belong to another family (Draw's Knife in the
   *  Scissors slot): listed under their family's name, a link to it. */
  others: Array<{ family: string; tools: ToolContribution[] }>;
  /** The note the card ends with (the first member's `familyHint`). */
  hint: string | null;
  count: number;
}

/**
 * The card of `slot`'s family (the brief, ch10): every usable tool of the
 * family across its slots, by sub-section, the slot's tools of other
 * families, and the family's note. `tools` is every registered tool in
 * rail order; planned and unusable tools are left out.
 */
export function familyCardOf(
  slot: SlotModel,
  face: ToolContribution,
  tools: readonly ToolContribution[],
  familyOf: (tool: ToolContribution) => string,
  usable: (tool: ToolContribution) => boolean,
): FamilyCard {
  const listed = familyToolsOf(slot, face, tools, familyOf, usable);
  const sections: FamilySection[] = [];
  for (const tool of listed.members) {
    const title = tool.subsection ?? null;
    const section = sections.find((s) => s.title === title);
    if (section) section.tools.push(tool);
    else sections.push({ title, tools: [tool] });
  }
  // The unnamed section first.
  sections.sort((a, b) => (a.title === null ? -1 : b.title === null ? 1 : 0));
  const others: FamilyCard["others"] = [];
  for (const tool of listed.others) {
    const name = familyOf(tool);
    const entry = others.find((o) => o.family === name);
    if (entry) entry.tools.push(tool);
    else others.push({ family: name, tools: [tool] });
  }
  const hint = listed.members.find((m) => m.familyHint)?.familyHint ?? null;
  return {
    family: listed.family,
    sections,
    others,
    hint,
    count: listed.members.length,
  };
}

/** Every family the rail offers, in rail order, as cards; and the planned
 *  tools, which no slot shows (the All tools inventory, 10.06). */
export function railInventory(
  slots: readonly SlotModel[],
  tools: readonly ToolContribution[],
  usable: (tool: ToolContribution) => boolean,
): { families: FamilyCard[]; planned: ToolContribution[] } {
  const familyOf = familyNamer(slots);
  const families: FamilyCard[] = [];
  for (const slot of slots)
    for (const tool of slot.members) {
      if (isPlanned(tool) || !usable(tool)) continue;
      const name = familyOf(tool);
      if (families.some((f) => f.family === name)) continue;
      families.push({
        ...familyCardOf(slot, tool, tools, familyOf, usable),
        others: [],
      });
    }
  return { families, planned: tools.filter(isPlanned) };
}
