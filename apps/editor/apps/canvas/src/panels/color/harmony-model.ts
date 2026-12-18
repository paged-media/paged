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

// What the picker's Harmony tab writes (Direct Layout 19.05): a harmony
// saved as a colour group of its colours, and one colour of it applied.
// Pure, so the plan is tested on its own.
//
//   · A HARMONY COLOUR'S SWATCH is named for its hex ("#E43420") and minted
//     under the Color guide's id for it (`Color/guide-e43420`), so a colour
//     painted from the guide and the same colour saved in a harmony are one
//     swatch. One that is already in the document, under that name (with or
//     without the #, any case) or that id, is reused, never duplicated.
//   · SAVE HARMONY names a colour group. A group of that name already in
//     the document is given exactly the harmony's colours; otherwise a new
//     group is made. Either way the missing swatches and the group are ONE
//     batch: one undo step.
//   · ADD COLORS (Direct Layout 11.28) adds the harmony's colours that are
//     not yet swatches, and nothing else: one batch, one undo step. How
//     many it adds is known, and shown, before it writes.

import type {
  ColorGroupSummary,
  Mutation,
  SwatchSummary,
} from "@paged-media/client";
import { rgbToHex, type Rgb } from "@paged-media/helpers";

import { editGroup } from "./swatch-model";

/** A harmony colour's swatch name: its hex in capitals. */
export const harmonyName = (c: Rgb): string => rgbToHex(c).toUpperCase();

/** The id a new harmony swatch is minted under. */
export const harmonySwatchId = (c: Rgb): string =>
  `Color/guide-${rgbToHex(c).slice(1)}`;

const bare = (name: string) => name.trim().replace(/^#/, "").toLowerCase();

/** The swatch that already holds `c`, if any. */
export function existingSwatch(
  swatches: readonly SwatchSummary[],
  c: Rgb,
): SwatchSummary | undefined {
  const hex = rgbToHex(c).slice(1);
  const id = harmonySwatchId(c);
  return swatches.find((s) => s.selfId === id || bare(s.name) === hex);
}

/** The group named `name` (trimmed, any case), if any. */
export function groupNamed(
  groups: readonly ColorGroupSummary[],
  name: string,
): ColorGroupSummary | undefined {
  const want = name.trim().toLowerCase();
  return groups.find((g) => g.name.trim().toLowerCase() === want);
}

export interface HarmonyMember {
  /** The colour, `#rrggbb`. */
  hex: string;
  /** Its swatch: the existing one, or the id it is created under. */
  id: string;
  /** The swatch is already in the document. */
  existing: boolean;
  /** The colour's channels (for a swatch that is created). */
  rgb: Rgb;
}

export interface HarmonySave {
  /** The group's name, as typed (trimmed). */
  name: string;
  /** The group of that name already in the document, which the save
   *  gives these colours instead of making a second one. */
  group: ColorGroupSummary | null;
  /** Each colour once, in the harmony's order. */
  members: readonly HarmonyMember[];
}

/** What saving `colours` as the group `name` does. */
export function planHarmonySave(
  name: string,
  colours: readonly Rgb[],
  swatches: readonly SwatchSummary[],
  groups: readonly ColorGroupSummary[],
): HarmonySave {
  const members: HarmonyMember[] = [];
  for (const c of colours) {
    const found = existingSwatch(swatches, c);
    const id = found?.selfId ?? harmonySwatchId(c);
    if (members.some((m) => m.id === id)) continue;
    members.push({
      hex: rgbToHex(c),
      id,
      existing: found !== undefined,
      rgb: c,
    });
  }
  return {
    name: name.trim(),
    group: groupNamed(groups, name) ?? null,
    members,
  };
}

/** The save reuses something already in the document (a group of that
 *  name, or swatches of these colours), so it asks before it writes. */
export const reusesExisting = (plan: HarmonySave): boolean =>
  plan.group !== null || plan.members.some((m) => m.existing);

/** The swatch a colour that is not yet in the document is created as. */
export function createHarmonySwatch(m: HarmonyMember): Mutation {
  return {
    op: "createSwatch",
    args: {
      spec: {
        selfId: m.id,
        name: harmonyName(m.rgb),
        space: "RGB",
        value: [m.rgb[0], m.rgb[1], m.rgb[2]],
        model: "Process",
      },
    },
  } as Mutation;
}

/** The save as ONE batch: the missing swatches, then the group. Null when
 *  the document already holds exactly this (nothing to write). */
export function harmonyMutation(plan: HarmonySave): Mutation | null {
  const ids = plan.members.map((m) => m.id);
  const ops: Mutation[] = plan.members
    .filter((m) => !m.existing)
    .map(createHarmonySwatch);
  if (plan.group) {
    const same =
      plan.group.members.length === ids.length &&
      plan.group.members.every((id, i) => id === ids[i]);
    if (!same) ops.push(editGroup(plan.group, ids));
  } else {
    ops.push({
      op: "createColorGroup",
      args: { spec: { name: plan.name, members: ids } },
    } as Mutation);
  }
  if (ops.length === 0) return null;
  return ops.length === 1
    ? ops[0]!
    : ({ op: "batch", args: { ops } } as Mutation);
}

/** The harmony's colours that are not swatches yet, each once: what Add
 *  colors creates. */
export function newHarmonyMembers(
  colours: readonly Rgb[],
  swatches: readonly SwatchSummary[],
): HarmonyMember[] {
  return planHarmonySave("", colours, swatches, []).members.filter(
    (m) => !m.existing,
  );
}

/** Add colors as ONE batch (one undo step); null when there is nothing to
 *  add. */
export function addHarmonyMutation(
  members: readonly HarmonyMember[],
): Mutation | null {
  const ops = members.filter((m) => !m.existing).map(createHarmonySwatch);
  if (ops.length === 0) return null;
  return ops.length === 1
    ? ops[0]!
    : ({ op: "batch", args: { ops } } as Mutation);
}
