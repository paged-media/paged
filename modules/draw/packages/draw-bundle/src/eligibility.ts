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

// DIRECT LAYOUT 08.11 — whether a Draw command applies to what is
// selected, and why not, answered before anything runs: the Draw menu
// keeps its rows and greys the ones that do not apply with the reason,
// the palette lists them with it, and an invocation that does not apply
// runs nothing (extensions ADR 348, amendment 4). The answer reads the
// selection as the host keeps it, synchronously (`host.selection.get()`,
// each id with its kind), so it is the same in every surface; what only
// the document can say (a group's members, a recipe's record) is still
// checked when the command runs.

import type {
  BundleHost,
  CommandApplicability,
  ElementId,
} from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

import { supportsPathOps } from "./commands/path-kinds";

const WHY = defineMessages("draw.eligibility", {
  blendTwo: "Select two paths or two groups to blend.",
  blendMixed: "Blend two paths or two groups, not a path and a group.",
  blendNotPath:
    "Only paths and groups blend, not an ellipse or a symbol instance.",
  repeatNothing: "Select the artwork to repeat.",
  repeatNotArtwork:
    "Text cannot be repeated: select a path, a shape or a group.",
});

const HERE: CommandApplicability = { state: "here" };
const no = (reason: string): CommandApplicability => ({
  state: "disabled",
  reason,
});

/** Blend ▸ Make: two paths, or two groups (their members pair by order). */
export function blendApplicability(
  selection: readonly ElementId[],
): CommandApplicability {
  if (selection.length !== 2) return no(t(WHY.blendTwo));
  const groups = selection.filter((id) => id.kind === "group").length;
  if (groups === 2) return HERE;
  if (groups === 1) return no(t(WHY.blendMixed));
  return selection.every(supportsPathOps) ? HERE : no(t(WHY.blendNotPath));
}

/** Repeat ▸ Radial, Grid, Mirror: artwork to repeat, text aside. */
export function repeatApplicability(
  selection: readonly ElementId[],
): CommandApplicability {
  if (selection.length === 0) return no(t(WHY.repeatNothing));
  const TEXT = new Set(["textFrame", "storyRange", "table", "tableCell"]);
  return selection.some((id) => !TEXT.has(id.kind))
    ? HERE
    : no(t(WHY.repeatNotArtwork));
}

const C = "media.paged.draw.command";

/** The commands that answer, by id. */
const CHECKS: Readonly<
  Record<string, (selection: readonly ElementId[]) => CommandApplicability>
> = {
  [`${C}.blendSelected`]: blendApplicability,
  [`${C}.makeRadialRepeat`]: repeatApplicability,
  [`${C}.makeGridRepeat`]: repeatApplicability,
  [`${C}.makeMirrorRepeat`]: repeatApplicability,
};

/** The `applicability` a Draw command registers with, if it has one. */
export function applicabilityOf(
  host: BundleHost,
  id: string,
): { applicability?: () => CommandApplicability } {
  const check = CHECKS[id];
  return check ? { applicability: () => check(host.selection.get()) } : {};
}
