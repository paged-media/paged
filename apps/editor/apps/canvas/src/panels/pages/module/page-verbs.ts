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

// The page verbs (Direct Layout PN-2; the brief's 15.01 and 18.18): Insert
// after, Append, Duplicate and Move act on a NAMED page, the same one from
// the thumbnails' footer, the list's actions, the Layout menu and the
// keyboard. The named page is the last page picked (the page selection),
// else the page in view: scrolling the panel or moving the camera never
// changes what a picked page's verbs act on. A new page takes the master
// of the page it follows, unless the caller names another.
//
// A refusal is returned in the engine's words, and the page selection is
// left as it was: the caller says why and nothing else moves.

import type { CanvasClient, Mutation, WorkerToMain } from "@paged-media/client";

import { refusalOf } from "../../../commands/object/report";

/** How a verb ended: the pages it made, or why the engine refused. */
export type VerbOutcome =
  | {
      readonly ok: true;
      readonly created: readonly string[];
      readonly order: readonly string[];
    }
  | { readonly ok: false; readonly refusal: string };

/** The page the verbs act on: the last page picked, else the page in view. */
export function namedTarget(
  picked: readonly string[],
  viewed: string | null,
): string | null {
  return picked.length > 0 ? picked[picked.length - 1]! : viewed;
}

function outcome(reply: WorkerToMain): VerbOutcome {
  const refusal = refusalOf(reply);
  if (refusal !== null) return { ok: false, refusal };
  const payload = (
    reply as { payload?: { createdPages?: string[]; pageIds?: string[] } }
  ).payload;
  return {
    ok: true,
    created: payload?.createdPages ?? [],
    order: payload?.pageIds ?? [],
  };
}

async function run(
  client: CanvasClient,
  mutation: Mutation,
): Promise<VerbOutcome> {
  try {
    return outcome(await client.mutate(mutation));
  } catch (err) {
    return {
      ok: false,
      refusal: err instanceof Error ? err.message : String(err),
    };
  }
}

/** `count` new pages after `after` (null: at the start), showing `master`
 *  (the engine's reference; null: none). One undo step. */
export function insertPagesAfter(
  client: CanvasClient,
  after: string | null,
  master: string | null,
  count = 1,
): Promise<VerbOutcome> {
  const one: Mutation = {
    op: "insertPage",
    args: { afterPageId: after as never, masterId: master },
  };
  return run(
    client,
    count <= 1
      ? one
      : ({ op: "batch", args: { ops: Array(count).fill(one) } } as Mutation),
  );
}

/** A copy of `page` right after it. One undo step. */
export function duplicatePage(
  client: CanvasClient,
  page: string,
): Promise<VerbOutcome> {
  return run(client, { op: "duplicatePage", args: { page: page as never } });
}

/** A copy of the whole spread `spread` (its id, or one of its pages')
 *  right after it, every page with its frames (engine ADR 1395). One undo
 *  step. */
export function duplicateSpread(
  client: CanvasClient,
  spread: string,
): Promise<VerbOutcome> {
  return run(client, { op: "duplicateSpread", args: { spread } } as Mutation);
}

/** Move `page` one place earlier (-1) or later (+1) in `order`. Null when
 *  it cannot move that way. */
export function movePageBy(
  client: CanvasClient,
  page: string,
  order: readonly string[],
  delta: -1 | 1,
): Promise<VerbOutcome> | null {
  const at = order.indexOf(page);
  const to = at + delta;
  if (at < 0 || to < 0 || to >= order.length) return null;
  // `after` is the page it should follow; none moves it to the start.
  const rest = order.filter((id) => id !== page);
  const after = to === 0 ? null : rest[to - 1]!;
  return run(client, {
    op: "movePage",
    args: { page: page as never, ...(after ? { after: after as never } : {}) },
  });
}
