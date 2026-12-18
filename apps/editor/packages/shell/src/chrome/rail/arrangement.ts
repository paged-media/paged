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

// The rail's arrangement (editor ADR 1255, Direct Layout 07.07 and ch10):
// which slots it shows and in what order, which tool each slot shows, and
// what a slot's family card lists. Pure: no React. The rail and its All
// tools panel read the same.

import { isRecord } from "../../lib/stored-settings";
import type { ToolContribution } from "../../registries/tool";
import type { EditorScope } from "../../state/editor-scope";
import { bindStoredSetting, storedSetting } from "../../state/stored-setting";
import { isPlanned, type SlotModel } from "./model";

/** One column of slots (the Direct Layout rail, 54 px) or two (the
 *  rail as it was: "Expanded"). */
export type RailLayout = "single" | "expanded";

/** What a family's slot shows: the tool last used in it, or always its
 *  default. */
export type RailOpensWith = "lastUsed" | "default";

export interface RailPrefs {
  /** Absent: the body's default (Direct Layout single, the cockpit two). */
  layout?: RailLayout;
  /** The slots the user pinned, by group, in their order. Absent: every
   *  slot, in the registry's order. */
  pins?: readonly string[];
  opensWith?: RailOpensWith;
}

export const RAIL_PREFS_KEY = "paged.toolRail.v2";

/** The rail's arrangement, kept per editor. A malformed field reads as
 *  unset (`railPrefsOf`). */
export const TOOL_RAIL_PREFS_SETTING = storedSetting<Record<string, unknown>>(
  RAIL_PREFS_KEY,
  {},
  isRecord,
);

// Settings ▸ Stored choices lists it and resets it; a mounted rail follows.
bindStoredSetting(TOOL_RAIL_PREFS_SETTING);

/** The arrangement a stored value says, its malformed fields dropped. */
export function railPrefsOf(stored: unknown): RailPrefs {
  if (!isRecord(stored)) return {};
  const out: { -readonly [K in keyof RailPrefs]: RailPrefs[K] } = {};
  if (stored.layout === "single" || stored.layout === "expanded")
    out.layout = stored.layout;
  if (
    Array.isArray(stored.pins) &&
    stored.pins.every((p): p is string => typeof p === "string")
  )
    out.pins = [...new Set(stored.pins)];
  if (stored.opensWith === "lastUsed" || stored.opensWith === "default")
    out.opensWith = stored.opensWith;
  return out;
}

export function readRailPrefs(scope: EditorScope): RailPrefs {
  return railPrefsOf(TOOL_RAIL_PREFS_SETTING.read(scope));
}

export function writeRailPrefs(scope: EditorScope, prefs: RailPrefs): void {
  const out: Record<string, unknown> = {};
  if (prefs.layout) out.layout = prefs.layout;
  if (prefs.pins) out.pins = [...prefs.pins];
  if (prefs.opensWith) out.opensWith = prefs.opensWith;
  TOOL_RAIL_PREFS_SETTING.write(scope, out);
}

/**
 * The tool `slot` shows: the one last used in it (unless the user chose
 * the default), else its default, else its first member the user can use.
 * Never a member they cannot (the profile or the features leave it out,
 * or it is planned): a slot whose last-used tool left the profile shows
 * its default again. A slot none of whose members is usable keeps its
 * default (the rail hides such a slot).
 */
export function railFaceOf(
  slot: SlotModel,
  options: {
    lastUsed?: string;
    usable: (tool: ToolContribution) => boolean;
    opensWith?: RailOpensWith;
  },
): ToolContribution {
  const ok = (t: ToolContribution | undefined): t is ToolContribution =>
    t !== undefined && !isPlanned(t) && options.usable(t);
  if (options.opensWith !== "default") {
    const last = slot.members.find((m) => m.id === options.lastUsed);
    if (ok(last)) return last;
  }
  if (ok(slot.defaultTool)) return slot.defaultTool;
  return slot.members.find(ok) ?? slot.defaultTool;
}

/** The slot of the Selection tool: a short rail keeps it. */
export const SELECTION_GROUP = "select";

export interface RailArrangement {
  /** The slots to draw, in order. */
  slots: SlotModel[];
  /** The group of a slot drawn only for now (a specialist picked from
   *  All tools, or the tool in hand when it is not pinned). */
  temporary: string | null;
  /** Slots a short rail left out (All tools still lists them). */
  hidden: number;
}

/**
 * The slots the rail draws. Pinned: the pins in their order, then the
 * tool in hand's slot, or the specialist picked from All tools, as a
 * temporary slot (never written into the pins). Not pinned: every slot.
 * When fewer slots fit than there are (`capacity`), the Selection slot,
 * the temporary slot and the tool in hand's slot stay, and the others
 * fill what is left in their order.
 */
export function arrangeRail(input: {
  slots: readonly SlotModel[];
  pins?: readonly string[];
  /** The group of a specialist picked from All tools. */
  picked?: string | null;
  /** The tool in hand's group. */
  active?: string | null;
  capacity?: number;
}): RailArrangement {
  const byGroup = new Map(input.slots.map((s) => [s.group, s]));
  const list: SlotModel[] = input.pins
    ? input.pins.map((g) => byGroup.get(g)).filter((s) => s !== undefined)
    : [...input.slots];
  let temporary: string | null = null;
  for (const group of [input.picked, input.active]) {
    if (!group || list.some((s) => s.group === group)) continue;
    const slot = byGroup.get(group);
    if (!slot) continue;
    list.push(slot);
    temporary ??= group;
  }
  const capacity = Math.max(0, Math.floor(input.capacity ?? Infinity));
  if (list.length <= capacity) return { slots: list, temporary, hidden: 0 };
  const keep = new Set<string>();
  for (const group of [
    SELECTION_GROUP,
    input.active ?? null,
    input.picked ?? null,
    temporary,
  ])
    if (group && keep.size < capacity && list.some((s) => s.group === group))
      keep.add(group);
  for (const s of list) {
    if (keep.size >= capacity) break;
    keep.add(s.group);
  }
  const slots = list.filter((s) => keep.has(s.group));
  return { slots, temporary, hidden: list.length - slots.length };
}

/** A family's name for each tool: its own `family`, else the first member
 *  of its group that names one, else its group's default tool's title. */
export function familyNamer(
  slots: readonly SlotModel[],
): (tool: ToolContribution) => string {
  const ofGroup = new Map<string, string>();
  for (const slot of slots)
    ofGroup.set(
      slot.group,
      slot.members.find((m) => m.family)?.family ?? slot.defaultTool.title,
    );
  return (tool) => tool.family ?? ofGroup.get(tool.group) ?? tool.title;
}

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
  const family = familyOf(face);
  const ok = (t: ToolContribution) => !isPlanned(t) && usable(t);
  const members = tools.filter((t) => ok(t) && familyOf(t) === family);
  const sections: FamilySection[] = [];
  for (const tool of members) {
    const title = tool.subsection ?? null;
    const section = sections.find((s) => s.title === title);
    if (section) section.tools.push(tool);
    else sections.push({ title, tools: [tool] });
  }
  // The unnamed section first.
  sections.sort((a, b) => (a.title === null ? -1 : b.title === null ? 1 : 0));
  const others: FamilyCard["others"] = [];
  for (const tool of slot.members) {
    if (!ok(tool) || familyOf(tool) === family) continue;
    const name = familyOf(tool);
    const entry = others.find((o) => o.family === name);
    if (entry) entry.tools.push(tool);
    else others.push({ family: name, tools: [tool] });
  }
  const hint = members.find((m) => m.familyHint)?.familyHint ?? null;
  return { family, sections, others, hint, count: members.length };
}

/** Every family the rail offers, in rail order, as cards; and the planned
 *  tools, which no slot shows (the All tools inventory, 10.06). */
export function railInventory(
  slots: readonly SlotModel[],
  tools: readonly ToolContribution[],
  usable: (tool: ToolContribution) => boolean,
): { families: FamilyCard[]; planned: ToolContribution[] } {
  const familyOf = familyNamer(slots);
  const slotOf = new Map<string, SlotModel>();
  for (const slot of slots)
    for (const m of slot.members) slotOf.set(m.id, slot);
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
