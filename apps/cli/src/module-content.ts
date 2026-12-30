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

// Module content a PDF written here shows as an older picture (editor plan
// G4): an object a module marks `pending` (paged.image's edited picture whose
// composite needs a GPU realm). It is reported, loudly: in the export's
// diagnostics, by `template check`, and `template fill -o x.pdf` refuses to
// write it. A web frame needs nothing from here: the native program draws it
// in every file it writes (engine ADR 1545).

import type { CliSession } from "./session";

/** The module objects whose `pending` row reads true: what a headless PDF
 *  draws as an older picture. Addresses, in kind order. */
export async function pendingContent(
  s: Pick<CliSession, "h">,
): Promise<string[]> {
  const out: string[] = [];
  const kinds = (await s.h.objects.kinds()).filter((k) => k.owner !== "core");
  for (const k of kinds) {
    let addresses: readonly string[] = [];
    try {
      addresses = await s.h.objects.query(k.kind);
    } catch {
      continue;
    }
    if (addresses.length === 0) continue;
    const rows = await s.h.objects.schema(addresses[0]!);
    if (!rows.some((r) => r.path === "pending")) continue;
    for (const a of addresses) {
      const v = await s.h.objects.get(a, "pending");
      if (v.kind === "value" && v.value === true) out.push(a);
    }
  }
  return out;
}

/** One diagnostic line per pending object. */
export const pendingLine = (address: string): string =>
  `pending ${address}: drawn as its last composite; this content needs a GPU host to render (open the document in the editor and save, then export)`;

/** Say what a PDF of the session's document shows as an older picture. */
export async function notePending(
  s: Pick<CliSession, "h" | "note">,
): Promise<void> {
  (await pendingContent(s)).map(pendingLine).forEach(s.note);
}
