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

// The editor's host-injected NATIVE-DOCUMENT backend for the plugin SDK
// (ADR-022 Phase 3).
//
// `host.nativeDocument` is the capability-gated, isolate-safe door an
// import/export plugin (paged.publish, the IDML adapter) uses to speak in
// terms of the WHOLE Paged-native document — replacing the non-isolate
// `host.editor.client` escape hatch for that job. The SDK owns the door +
// the `readNative`/`openNative` gates; the editor's only job is this
// backend over the live engine client:
//   • reads  — the core-owned native parts, via the `readPagedPart` /
//     `listPagedParts` wire ops at the well-known `paged/core/…` paths (a
//     PRIVILEGED cross-namespace read, not a plugin's own `host.parts`
//     subtree, which is exactly why it is separately gated).
//   • open   — replace the active document via `client.loadDocument` (the
//     binary side-channel); an importer produces native bytes and hands
//     them here. It asks the replace question first (ADR 230): every
//     importer that opens a document — File ▸ Open PDF…, a dropped .docx,
//     a plugin's own open — replaces an edited document only after the
//     user said so. Keeping it rejects with an `AbortError`.
//   • create — a blank document in the active one's place, after the same
//     question, with what the module fills it with as its first state: no
//     step to undo, and nothing to save.

import type { CanvasClient } from "@paged-media/client";
import { defineMessages, t } from "@paged-media/strings";
import type { NewDocumentPages } from "@paged-media/plugin-api";
import type { CreateBundleHostOptions } from "@paged-media/plugin-sdk";
import {
  allowImportReplace,
  confirmOpen,
  currentImportName,
  importReplaceAllowed,
  replaceDeclinedError,
  type EditorScope,
} from "@paged-media/shell";

const M = defineMessages("app.pluginNativeDocument", {
  opening: "Opening {name}",
  openingImported: "Opening the imported document",
  importedDocument: "Imported document",
});

/** The injected backend the SDK's `host.nativeDocument` door forwards to. */
type NativeDocumentBackend = NonNullable<
  CreateBundleHostOptions["nativeDocument"]
>;

// The core-owned native part paths (mirrors paged-store's DOCUMENT_PGM_PATH
// and paged-composition's DOCUMENT_PGD_PATH). Kept as literals here — they
// are a stable wire contract, not code the editor imports from the engine.
const DOCUMENT_PGM_PATH = "paged/core/model/document.pgm";
const DOCUMENT_PGD_PATH = "paged/core/composition/document.pgd";
const CORE_PARTS_PREFIX = "paged/core/";

/**
 * Build the editor's native-document backend over the live engine client
 * (the same thunk idiom as the other backends — resolved at call time so it
 * survives client reloads). Reads answer the honest `null`/`[]` when there
 * is no client or the part is absent; `open` rejects with no client.
 */
export function createEditorNativeDocumentBackend(
  // The editor's scope: its replace question and its import session.
  scope: EditorScope,
  getClient: () => CanvasClient | null,
  // Full-document open orchestration (loadDocumentFile-equivalent: load with
  // the default font, then setHandle + snapshot). Injected so an importer that
  // OPENS a new document (paged.publish's .idml, paged.pdf's .pdf) actually
  // ACTIVATES it in the view. Without it, a bare `client.loadDocument` loads
  // the worker model but leaves the app's document handle null — the canvas +
  // document-map gate on `handle.pageCount`, so nothing renders. Optional: the
  // backend still works (worker-only) in isolation / tests when it's absent.
  openBytes?: (bytes: Uint8Array, name: string) => Promise<void>,
  // File ▸ New's orchestration for `create`, which the door has only with it.
  makeBlank?: (pages: NewDocumentPages) => Promise<void>,
): NativeDocumentBackend {
  async function readPart(path: string): Promise<Uint8Array | null> {
    const client = getClient();
    if (!client) return null;
    try {
      const reply = await client.send({
        kind: "readPagedPart",
        payload: { path },
      });
      if (reply.kind !== "pagedPartRead" || !reply.payload.found) return null;
      return Uint8Array.from(reply.payload.bytes);
    } catch {
      // The engine cannot read the part (no document, the worker gone): it
      // reads as absent. An engine failure reaches the user through the
      // client's fatal notice.
      return null;
    }
  }

  /** One import is one replacement: asked about once, even when the
   *  importer opens twice on the way (its own half-built document is
   *  nothing the user could lose). The name is the file the user chose,
   *  when the shell runs the import (File ▸ Open…, a drop, Open PDF…). */
  async function mayReplace(client: CanvasClient): Promise<void> {
    if (importReplaceAllowed(scope)) return;
    const name = currentImportName(scope);
    const proceed = await confirmOpen(scope, client, {
      action: name ? t(M.opening, { name }) : t(M.openingImported),
      // The question names what opens next (Direct Layout 13.14), as
      // File ▸ Open's own does.
      documentName: name ?? null,
    });
    if (!proceed) throw replaceDeclinedError();
    allowImportReplace(scope);
  }

  return {
    readModel: () => readPart(DOCUMENT_PGM_PATH),
    readComposition: () => readPart(DOCUMENT_PGD_PATH),

    async listParts(prefix?: string): Promise<string[]> {
      const client = getClient();
      if (!client) return [];
      const rel = (prefix ?? "").replace(/^\/+/, "");
      const full = rel ? CORE_PARTS_PREFIX + rel : CORE_PARTS_PREFIX;
      try {
        const reply = await client.send({
          kind: "listPagedParts",
          payload: { prefix: full },
        });
        return reply.kind === "pagedPartList" ? reply.payload.paths : [];
      } catch {
        // The engine cannot list the parts (no document, the worker gone):
        // none are listed. An engine failure reaches the user through the
        // client's fatal notice.
        return [];
      }
    },

    async open(bytes: Uint8Array): Promise<void> {
      const client = getClient();
      if (!client)
        throw new Error("no engine client to load the document into");
      await mayReplace(client);
      // Prefer the full shell orchestration so the opened document activates
      // in the view (setHandle + snapshot + default font). Fall back to the
      // bare worker load when no orchestration is injected — that call
      // passes no font bytes, and the default face now arrives through the
      // client's `defaultFontProvider` (U5/A7), so text in fonts the
      // imported document cannot resolve still renders instead of
      // silently disappearing.
      if (openBytes) {
        await openBytes(bytes, t(M.importedDocument));
        return;
      }
      await client.loadDocument(bytes);
    },

    ...(makeBlank && {
      async create(pages, fill) {
        const before = getClient();
        if (!before) throw new Error("no engine client to make a document in");
        await mayReplace(before);
        await makeBlank(pages);
        const made = getClient();
        await fill?.();
        // Another document on screen by now keeps its history and its edits.
        if (!made || getClient() !== made) return;
        await made.startHistory();
        made.markSaved();
      },
    }),
  };
}
