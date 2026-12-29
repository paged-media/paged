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

/** What a swatch reference is called: its swatch's or its gradient's name.
 *  A gradient without one is a gradient, and a swatch the document does not
 *  list is named by its id, which is InDesign's name for it. */
export function paintName(
  ref: string,
  named: ReadonlyArray<{ readonly selfId: string; readonly name: string }>,
  gradientWord: string,
): string {
  const name = named.find((n) => n.selfId === ref)?.name;
  if (name && name !== ref) return name;
  return ref.startsWith("Gradient/") ? gradientWord : ref.replace(/^\w+\//, "");
}

/** What stands for no paint: nothing, or the reserved swatch. */
const NONE = new Set(["", "None", "Swatch/None"]);
export const isNonePaint = (ref: string | null): boolean =>
  ref === null || NONE.has(ref);
