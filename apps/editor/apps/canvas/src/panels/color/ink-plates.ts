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

// The Ink manager's plates (Direct Layout 19.08): where each spot ink
// prints once its staged aliases are applied, how many plates that makes,
// and the alias loops that cannot be applied.
//
// The rule is the engine's ink routing (engine ADR 1391): a spot ink prints
// on the process plates when it, or the ink its alias chain ends at,
// converts to process; else on the plate its alias chain ends at; else on
// its own. An alias to an ink that is itself an alias therefore prints on
// the plate the chain ends at, and the Ink manager writes that plate as the
// alias (`aliasWrites`): one hop, which every reader of the setting prints
// the same. A chain that comes back to an ink it passed is a loop, which
// has no plate: the Ink manager refuses it and names its inks.

import type { InkSummary } from "@paged-media/client";

/** The four process plates. */
export const PROCESS_PLATES = 4;

/** Staged aliases: a spot id → the spot id it prints on (null: its own). */
export type StagedAliases = Readonly<Record<string, string | null>>;

/** Where a spot ink prints. */
export type InkDestination =
  /** On its own plate. */
  | { kind: "own" }
  /** On the process plates: it converts, or the end of its chain does. */
  | { kind: "process"; through: string | null }
  /** On another spot ink's plate, the end of its alias chain. */
  | { kind: "spot"; plate: string; through: string[] }
  /** On no plate: its alias chain loops. */
  | { kind: "loop" };

/** The inks with the staged aliases in place of the engine's. */
export function withStaged(
  inks: readonly InkSummary[],
  staged: StagedAliases,
): InkSummary[] {
  return inks.map((ink) =>
    Object.prototype.hasOwnProperty.call(staged, ink.spotId)
      ? { ...ink, aliasTo: staged[ink.spotId] ?? null }
      : ink,
  );
}

/** The staged aliases that differ from the engine's, in the inks' order. */
export function stagedChanges(
  inks: readonly InkSummary[],
  staged: StagedAliases,
): InkSummary[] {
  return inks.filter(
    (ink) =>
      Object.prototype.hasOwnProperty.call(staged, ink.spotId) &&
      (staged[ink.spotId] ?? null) !== (ink.aliasTo ?? null),
  );
}

const byId = (inks: readonly InkSummary[]) =>
  new Map(inks.map((ink) => [ink.spotId, ink] as const));

/** Where `spotId` prints among `inks`. */
export function destinationOf(
  inks: readonly InkSummary[],
  spotId: string,
): InkDestination {
  const all = byId(inks);
  const seen = new Set<string>();
  const through: string[] = [];
  let at = spotId;
  for (;;) {
    const ink = all.get(at);
    if (ink?.convertToProcess)
      return { kind: "process", through: at === spotId ? null : at };
    const next = ink?.aliasTo ?? null;
    if (next === null || next === at || !all.has(next)) break;
    seen.add(at);
    if (seen.has(next)) return { kind: "loop" };
    if (at !== spotId) through.push(at);
    at = next;
  }
  return at === spotId ? { kind: "own" } : { kind: "spot", plate: at, through };
}

/** How many plates the inks print on: the four process plates and each
 *  spot ink on its own plate (neither aliased nor converted to process). */
export function plateCount(inks: readonly InkSummary[]): number {
  return (
    PROCESS_PLATES +
    inks.filter((ink) => destinationOf(inks, ink.spotId).kind === "own").length
  );
}

/** The spot plates two or more inks print on, with those inks (the plate's
 *  own first), in the inks' order. */
export function sharedPlates(
  inks: readonly InkSummary[],
): Array<{ plate: string; inks: string[] }> {
  const out = new Map<string, string[]>();
  for (const ink of inks) {
    const to = destinationOf(inks, ink.spotId);
    const plate =
      to.kind === "own" ? ink.spotId : to.kind === "spot" ? to.plate : null;
    if (plate === null) continue;
    const list = out.get(plate) ?? [];
    if (plate === ink.spotId) list.unshift(ink.spotId);
    else list.push(ink.spotId);
    out.set(plate, list);
  }
  return [...out]
    .filter(([, list]) => list.length > 1)
    .map(([plate, list]) => ({ plate, inks: list }));
}

/** The alias loops among the inks, each as the spot ids around it in alias
 *  order, starting at its first ink in the inks' order; each loop once. */
export function aliasLoops(inks: readonly InkSummary[]): string[][] {
  const all = byId(inks);
  const order = new Map(inks.map((ink, i) => [ink.spotId, i] as const));
  const loops: string[][] = [];
  const done = new Set<string>();
  for (const ink of inks) {
    const path: string[] = [];
    let at: string | null = ink.spotId;
    while (at !== null && !done.has(at) && !path.includes(at)) {
      path.push(at);
      const next: string | null = all.get(at)?.aliasTo ?? null;
      at = next !== null && all.has(next) && next !== at ? next : null;
    }
    if (at !== null && path.includes(at)) {
      const loop = path.slice(path.indexOf(at));
      const first = loop.reduce((a, b) =>
        (order.get(a) ?? 0) <= (order.get(b) ?? 0) ? a : b,
      );
      const start = loop.indexOf(first);
      loops.push([...loop.slice(start), ...loop.slice(0, start)]);
    }
    for (const id of path) done.add(id);
  }
  return loops;
}

/** The `set` writes that apply the staged aliases, one per changed ink: an
 *  alias to an ink whose chain goes on is written as the plate the chain
 *  ends at (see the file's head). Null when a loop refuses them. */
export function aliasWrites(
  inks: readonly InkSummary[],
  staged: StagedAliases,
): Array<{ spotId: string; aliasTo: string | null }> | null {
  const next = withStaged(inks, staged);
  if (aliasLoops(next).length > 0) return null;
  return stagedChanges(inks, staged).map((ink) => {
    const to = destinationOf(next, ink.spotId);
    const chosen = staged[ink.spotId] ?? null;
    return {
      spotId: ink.spotId,
      aliasTo: to.kind === "spot" ? to.plate : chosen,
    };
  });
}
