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

// MOVED MENU ROWS (editor ADR 1248; PM-0013, amendment 2). A menu row's
// address is its public `menu:` id. When a row moves (Direct Layout MN-3),
// its route keeps its command and its route name and records the address
// it had in `formerPaths`; the old id then leaves feature-ids.json, and
// it must leave through a deprecation with the new address as its
// replacement. `bun scripts/feature-ids.mjs --deprecate-moved` files those
// entries in apps/canvas/deprecated-menu-ids.json from what this module
// computes, so a moved id is never deleted by hand.

/**
 * The deprecation entries for menu ids that left because their rows moved.
 *
 * @param {readonly string[]} lost   feature ids the ledger lists that the
 *   editor no longer has and no deprecation names yet
 * @param {ReadonlyArray<{ kind: string, id: string, formerPaths?: readonly string[] }>} items
 *   the surface's live items (`enumerateSurface(...).items`)
 * @param {string} version  the release the tree builds (`0.91.0-dev`)
 * @returns {{ entries: Array<{ id: string, replacement: string, deprecatedIn: string, removeIn: string }>, unexplained: string[] }}
 *   one entry per lost `menu:` id a live route names among its former
 *   paths; the lost ids no route claims (they still fail the check)
 */
export function movedMenuDeprecations(lost, items, version) {
  const movedTo = new Map();
  const claimedTwice = new Set();
  for (const item of items) {
    if (item.kind !== "menu") continue;
    for (const from of item.formerPaths ?? []) {
      if (movedTo.has(from) && movedTo.get(from) !== item.id)
        claimedTwice.add(from);
      movedTo.set(from, item.id);
    }
  }
  const window = deprecationWindow(version);
  const entries = [];
  const unexplained = [];
  for (const id of lost) {
    const from = id.startsWith("menu:") ? id.slice("menu:".length) : null;
    const to = from === null ? undefined : movedTo.get(from);
    if (to === undefined || claimedTwice.has(from)) {
      unexplained.push(id);
      continue;
    }
    entries.push({ id, replacement: `menu:${to}`, ...window });
  }
  return { entries, unexplained };
}

/** A deprecation's window: from the release the tree builds to two minor
 *  releases later (`0.91.0-dev` → 0.91.0 → 0.93.0). */
export function deprecationWindow(version) {
  const m = /^(\d+)\.(\d+)\.\d+(?:-[0-9A-Za-z.-]+)?$/.exec(version ?? "");
  if (!m) throw new Error(`"${version}" is not a release version`);
  const major = Number(m[1]);
  const minor = Number(m[2]);
  return {
    deprecatedIn: `${major}.${minor}.0`,
    removeIn: `${major}.${minor + 2}.0`,
  };
}
