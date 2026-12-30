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

// What an `.abr` export leaves out of a brush preset. The paged JSON
// format keeps every setting; Photoshop's `.abr`, as the engine's writer
// produces it (image-engine brushes.rs, "NOT EXPORTED, and why"), has no
// place for a texture (its pattern record is kept opaque), a dual tip's
// own image (written as a computed round tip), symmetry or Lock
// Transparent Pixels (tool state in Photoshop, not preset fields). The
// Brush Presets panel lists these per preset before an `.abr` export.

import { defineMessages, t } from "@paged-media/strings";

import { DEFAULT_BRUSH_DYNAMICS } from "./brush-dynamics";
import type { UserBrushPreset } from "./brush-presets";

const M = defineMessages("image.brushPresetExport", {
  notes: " Not carried over: {list}.",
});

/** What an `.abr` import could not bring across — the reader's warnings
 *  and each preset's unapplied fields — as a sentence to append to the
 *  import status, or "" when everything arrived. */
export function abrImportNotes(notes: readonly string[]): string {
  return notes.length > 0 ? t(M.notes, { list: notes.join("; ") }) : "";
}

export type AbrOmission = "texture" | "dualTip" | "symmetry" | "lockAlpha";

/** The settings of `p` an `.abr` export cannot carry, in a fixed order. */
export function abrOmissions(p: UserBrushPreset): AbrOmission[] {
  const d = p.dynamics;
  const out: AbrOmission[] = [];
  if (d.texture.enabled) out.push("texture");
  if (d.dual.enabled && d.dual.bitmap) out.push("dualTip");
  if (d.symmetry.kind !== DEFAULT_BRUSH_DYNAMICS.symmetry.kind)
    out.push("symmetry");
  if (d.lockAlpha) out.push("lockAlpha");
  return out;
}
