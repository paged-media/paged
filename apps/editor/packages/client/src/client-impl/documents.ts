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

// Opening documents and reading what describes one as a whole: the handle,
// the meta, the counts, an edit scope.
// The bodies of the `CanvasClient` methods of that group; the class holds
// their signatures and documentation and calls these.
// Internal to `@paged-media/client`: not exported from the package index.

import type {
  DocumentHandle,
  DocumentMeta,
  DocumentStats,
  ElementId,
  PageSetup,
} from "../protocol";
import type { EditScope } from "./api";
import type { ClientCore } from "./core";
import { itemKey } from "./support";

/** `CanvasClient.loadDocument`. */
export async function loadDocument(
  core: ClientCore,
  bytes: Uint8Array,
  font?: Uint8Array,
  cmykIccProfile?: Uint8Array,
  /** v84 (engine ADR 1314) — `firstPages` (page indices) loads
   *  progressively: those pages are composed first and the handle is
   *  `provisional`; the worker composes the rest, the pages in view
   *  first, and `compositionProgress` notifications report each step
   *  ({@link whenComposed}). */
  options: { firstPages?: readonly number[] } = {},
): Promise<DocumentHandle> {
  // U5/A7 — no explicit font ⇒ ask the provider, so a caller that
  // never thought about fonts (the plugin native-document fallback,
  // a bare test load) still gets the default-face fallback for
  // unresolvable document fonts. The result rides the binary
  // side-channel exactly like caller-passed bytes.
  const fontBytes = font ?? (await core.resolveDefaultFont());
  const refused = core.refused();
  if (refused) throw refused;
  const handle = await core.replacingDocument(
    () => {
      const seq = core.nextSeq++;
      const promise = new Promise<DocumentHandle>((resolve, reject) => {
        core.loadDocPending.set(seq, { resolve, reject });
      });
      core.claim(seq);
      const transfer: Transferable[] = [bytes.buffer];
      if (fontBytes) transfer.push(fontBytes.buffer);
      if (cmykIccProfile) transfer.push(cmykIccProfile.buffer);
      core.worker.postMessage(
        {
          kind: "loadDocumentBinary",
          seq,
          bytes,
          font: fontBytes ?? null,
          cmykIccProfile: cmykIccProfile ?? null,
          firstPages: options.firstPages ? [...options.firstPages] : null,
          // Engine ADR 1396 — the document this load replaces, or (a
          // document's client with none yet) a load beside the open ones.
          doc: core.address("loadDocument") ?? null,
          open: core.opensBeside ? "add" : null,
        },
        // Transfer ownership of the underlying buffers; the caller's
        // Uint8Array references become unusable after this. Saves a
        // copy in V8.
        transfer,
      );
      return promise;
    },
    () => true,
  );
  core.composition.provisional = handle.provisional === true;
  await core.registerDefaultFontFaces();
  return handle;
}

/** `CanvasClient.cancelLoad`. The reply's bookkeeping (the open document
 *  closed, composition waiters woken) is the pump's (`trackEdits`), so a
 *  cancel sent past this method closes the document here too. */
export async function cancelLoad(
  core: ClientCore,
): Promise<{ cancelled: boolean; docId: string | null }> {
  const reply = await core.client.send({ kind: "cancelLoad" });
  if (reply.kind !== "loadCancelled")
    throw new Error(`unexpected reply: ${reply.kind}`);
  return {
    cancelled: reply.payload.cancelled,
    docId: reply.payload.docId ?? null,
  };
}

/** `CanvasClient.composedHandle`. */
export function composedHandle(
  core: ClientCore,
  handle: DocumentHandle,
): DocumentHandle {
  if (handle.provisional !== true || core.composition.provisional) {
    return handle;
  }
  const final = core.composition.final;
  const rest = { ...handle, provisional: false, composedPages: [] };
  if (!final?.pageStructureChanged || !final.pageSizesPt) return rest;
  return {
    ...rest,
    pageCount: final.pageIds.length,
    pageIds: final.pageIds,
    pageSizesPt: final.pageSizesPt,
    pageOriginsPt: final.pageOriginsPt ?? [],
  };
}

/** `CanvasClient.newBlankDocument`. */
export async function newBlankDocument(
  core: ClientCore,
  widthPt: number,
  heightPt: number,
  font?: Uint8Array,
  layout?: { pages?: number; facingPages?: boolean; setup?: PageSetup },
): Promise<DocumentHandle> {
  // U5/A7 — same default-font door as `loadDocument`; this path rides
  // the JSON channel, so the bytes go as `number[]` like a
  // caller-passed font would.
  const fontBytes = font ?? (await core.resolveDefaultFont());
  const reply = await core.client.send({
    kind: "newBlankDocument",
    payload: {
      widthPt,
      heightPt,
      font: fontBytes ? Array.from(fontBytes) : null,
      ...(layout?.pages !== undefined ? { pages: layout.pages } : {}),
      ...(layout?.facingPages ? { facingPages: true } : {}),
      ...(layout?.setup ? { setup: layout.setup } : {}),
    },
  });
  if (reply.kind === "documentLoaded") {
    await core.registerDefaultFontFaces();
    return reply.payload;
  }
  if (reply.kind === "loadFailed") {
    const e = reply.payload.error;
    throw new Error(
      `new document failed (${e.kind}): ${"message" in e ? e.message : ""}`,
    );
  }
  throw new Error(`unexpected reply kind: ${reply.kind}`);
}

/** `CanvasClient.documentStats`. */
export async function documentStats(
  core: ClientCore,
): Promise<DocumentStats | null> {
  const reply = await core.client.send({
    kind: "setSelection",
    payload: { selection: core.lastSelection },
  });
  return reply.kind === "stats" ? reply.payload : null;
}

/** `CanvasClient.editScope`. */
export async function editScope(
  core: ClientCore,
  root: ElementId,
): Promise<EditScope> {
  const key = `${core.editCount}|${JSON.stringify(root)}`;
  const cached = core.scopeCache.get(key);
  if (cached) return cached;
  const reply = await core.client.send({
    kind: "requestScopeContains",
    payload: { root, ids: [], members: true },
  });
  if (reply.kind !== "scopeContains")
    throw new Error(`unexpected reply: ${reply.kind}`);
  const p = reply.payload;
  const members = p.members ?? [];
  const stories = p.stories ?? [];
  const memberKeys = new Set(members.map((m) => itemKey(m)));
  const storySet = new Set(stories);
  const rootKey = itemKey(root);
  const scope: EditScope = {
    root,
    found: p.found,
    members,
    stories,
    revision: p.revision,
    contains: (id) => {
      if (!p.found) return false;
      if (
        id.kind === "storyRange" ||
        id.kind === "table" ||
        id.kind === "tableCell"
      )
        return storySet.has(id.id.story_id);
      const k = itemKey(id);
      return k === rootKey || memberKeys.has(k);
    },
  };
  // One entry per root and document state: an edit makes the old keys
  // unreachable, so the map is cleared rather than left to grow.
  if (core.scopeCacheEdit !== core.editCount) {
    core.scopeCache.clear();
    core.scopeCacheEdit = core.editCount;
  }
  core.scopeCache.set(key, scope);
  return scope;
}

/** `CanvasClient.documentMeta`. */
export async function documentMeta(core: ClientCore): Promise<DocumentMeta> {
  const reply = await core.client.send({
    kind: "requestDocumentMeta",
  });
  if (reply.kind !== "documentMetaReply") {
    throw new Error(`unexpected reply: ${reply.kind}`);
  }
  const meta = reply.payload.meta;
  // Fold the host's active page in. The engine deliberately reports
  // `activePage: null` — `CanvasModel::document_meta` says active
  // page is application state (camera focus + Pages-panel selection)
  // that the worker does not track, and leaves it to "consumers to
  // fold their own active-page state in when they need it". This is
  // that fold, and until it existed nobody had done it.
  //
  // It is not cosmetic. Every first-party bundle that mints a page
  // item resolves its target the same way — paged.web's `insert.ts`,
  // paged.data's `lower.ts`, paged.doc's `place.ts`, paged.draw's
  // `resolveTargetPage`, paged.sheet's `activePageId` all read
  // `meta.activePage` and fall back to `pages[0]`. With the engine
  // always answering null, that fallback was the ONLY branch: on a
  // one-page document nothing looked wrong, and on a sixteen-page
  // one every plugin dropped its work onto page 1 no matter which
  // page the user was looking at. Reparenting cannot repair it after
  // the fact either — `MoveNode`'s `new_parent` is deliberately not
  // on the wire.
  const folded =
    core.activePageHint && !meta.activePage
      ? { ...meta, activePage: core.activePageHint }
      : meta;
  // The engine's `dirty` means "differs from the LOAD": it has no save
  // point. Fold the host's in: nothing edited since reads clean, and once
  // the document was written somewhere, one taken back to how it was loaded
  // is not what the file holds.
  const edited = core.savedAtEdit !== core.editCount;
  const dirty = edited && (folded.dirty || core.written);
  return dirty === folded.dirty ? folded : { ...folded, dirty };
}
