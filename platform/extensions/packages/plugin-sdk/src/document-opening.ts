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

// The writes a bundle makes as part of opening a document
// (`host.document.whileOpening`, editor ADR 1203, amendment 3): a module
// bringing what an older version saved up to date. The editor counts every
// reply that can change the document as an edit (`CanvasClient.markSaved`),
// so such a migration read as "Unsaved changes" the moment a file opened.
//
// A scope notes the client's edit mark and whether the document read as its
// file; this bundle's writes that land while one of its scopes runs are
// counted. When the last scope on that client ends, the document is marked
// saved again only if it read as its file before and the mark moved by
// exactly the counted writes: an edit of the user's, or another bundle's
// write, in the meantime leaves it reading edited. Scopes of several bundles
// on one client share one ledger, so migrations that run side by side
// still add up.

import type {
  MutationOutcome,
  PagedClient,
  PagedEditor,
} from "@paged-media/plugin-api";

import { hadNothingToDo } from "./document-change";

type MutateReply = Awaited<ReturnType<PagedEditor["client"]["mutate"]>>;

interface Ledger {
  /** Scopes running on the client, of every bundle. */
  depth: number;
  /** The client's edit mark when the first of them began. */
  start: number;
  /** Counted writes since. */
  writes: number;
  /** Whether the document read as its file then; settles once read. */
  clean: Promise<boolean>;
}

const LEDGERS = new WeakMap<PagedClient, Ledger>();

export interface DocumentOpening {
  /** `host.document.whileOpening`. */
  run<T>(writes: () => Promise<T>): Promise<T>;
  /** A part write or delete of this bundle's landed. */
  landed(): void;
  /** A `Mutate` reply as the bundle-facing outcome, counted when applied. */
  outcome(reply: MutateReply): MutationOutcome;
}

export function createDocumentOpening(
  client: () => PagedClient,
): DocumentOpening {
  /** The ledger this bundle's scopes count into, while one runs. */
  let active: Ledger | null = null;
  let depth = 0;
  const landed = () => {
    if (active) active.writes += 1;
  };
  const end = (c: PagedClient, ledger: Ledger, clean: boolean) => {
    ledger.depth -= 1;
    if (ledger.depth > 0) return;
    LEDGERS.delete(c);
    if (clean && c.editMark !== undefined)
      if (c.editMark - ledger.start === ledger.writes) c.markSaved?.();
  };
  return {
    async run(writes) {
      const c = client();
      // A client without a save point (a headless host) has nothing to keep.
      if (c.editMark === undefined || !c.markSaved) return writes();
      let ledger = LEDGERS.get(c);
      if (!ledger) {
        ledger = {
          depth: 0,
          start: c.editMark,
          writes: 0,
          clean: c.documentMeta().then(
            (meta) => meta.dirty !== true,
            () => false,
          ),
        };
        LEDGERS.set(c, ledger);
      }
      ledger.depth += 1;
      active = ledger;
      depth += 1;
      // Every scope waits for the first one's reading: a write that landed
      // before it would read as an edit.
      const clean = await ledger.clean;
      try {
        return await writes();
      } finally {
        depth -= 1;
        if (depth === 0) active = null;
        end(c, ledger, clean);
      }
    },
    landed,
    outcome(reply) {
      if (reply.kind === "mutationApplied") {
        // The client counts no edit for one that changed nothing.
        if (!hadNothingToDo(reply.payload)) landed();
        // `minted` is copied through when the engine sent it (additive on
        // the wire): a batch's `createdId` is only its LAST creation, so
        // without the list a bundle could not learn what its batch made.
        // `createdPages` likewise: pages are not elements, so `minted`
        // never names one.
        const minted = reply.payload.minted;
        const createdPages = reply.payload.createdPages;
        const changedIds = reply.payload.changedIds;
        return {
          applied: true,
          createdId: reply.payload.createdId ?? null,
          pageIds: reply.payload.pageIds,
          ...(minted !== undefined ? { minted } : {}),
          ...(createdPages !== undefined ? { createdPages } : {}),
          ...(changedIds !== undefined ? { changedIds } : {}),
          ...(typeof reply.payload.appliedSeq === "number"
            ? { appliedSeq: reply.payload.appliedSeq }
            : {}),
        };
      }
      return {
        applied: false,
        error:
          reply.kind === "mutationFailed"
            ? (reply as { payload?: unknown }).payload
            : reply,
      };
    },
  };
}
