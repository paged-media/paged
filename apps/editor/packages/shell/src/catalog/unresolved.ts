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

// A field that cannot say its value yet (study 09.18): its text
// selection's story range is not read, its targets' values are not read
// (the read in flight is the last selection's), or the read failed. Not
// Mixed (the values differ) and not Auto (the value is computed): a field
// in this state shows "…" and writes nothing. The control bar's fields and
// the host's text pickers read it the same way.

/** True while `field` cannot say its value. `textSelected`: the field
 *  reads the text selection, and there is one. */
export function isUnresolved(
  field: {
    state: { state: string; code?: string };
    addresses: readonly string[];
    targets: readonly { address: string }[];
  },
  textSelected: boolean,
): boolean {
  if (field.state.state === "refused" && field.state.code === "failed")
    return true;
  if (field.addresses.length === 0) return textSelected;
  return (
    field.targets.length !== field.addresses.length ||
    field.targets.some((t, i) => t.address !== field.addresses[i])
  );
}
