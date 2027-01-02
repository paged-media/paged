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

// The isolate-safe NATIVE-DOCUMENT door (ADR-021 / document-model direction):
// capability-gated read access to the host document's CORE-OWNED native parts
// (the `paged/core/` subtree — the native MODEL + COMPOSITION parts, which a
// plugin can neither write nor namespace under `host.parts`) PLUS the ability
// to LOAD a plugin-produced native/importable package as the active document.
// It forwards to an EDITOR-INJECTED backend (exactly like `host.assets` /
// `assetSource`), replacing the non-isolate `host.editor.client` escape hatch
// for importers/exporters.
//
// Always present — when the host injects no backend, `readModel`/`readComposition`
// answer `null`, `listParts` is `[]`, `open` REJECTS (the honest no-backend
// door), and `supports("document.readNative@1")` /
// `supports("document.openNative@1")` are false. Capability-gated: the reads
// require `capabilities.document.readNative`; `open` requires
// `capabilities.document.openNative`, and so does `create`, which a host offers
// that answers `supports("document.createNative@1")`.

/** The pages of a new document, all alike. In points. */
export interface NewDocumentPages {
  size: readonly [width: number, height: number];
  /** Default 1. */
  count?: number;
  /** The margin on every side of a page. Default none. */
  margin?: number;
}

export interface NativeDocumentSurface {
  /** Read the core-owned native MODEL part (`paged/core/model/document.pgm`)
   *  bytes, or null if the document carries no native model part. */
  readModel(): Promise<Uint8Array | null>;
  /** Read the core-owned COMPOSITION part (`paged/core/composition/document.pgd`)
   *  bytes, or null if absent. */
  readComposition(): Promise<Uint8Array | null>;
  /** List the container's `paged/core/` native part paths (optionally under a
   *  relative prefix). Empty when the host wires no backend. */
  listParts(prefix?: string): Promise<string[]>;
  /** Replace the active document by loading a native/importable package
   *  (an importer plugin produces these bytes, e.g. from IDML). When the
   *  active document has unsaved edits the host asks the user first (save,
   *  don't save, cancel); when they keep it, nothing changes and the
   *  promise rejects with an error named `AbortError`. */
  open(bytes: Uint8Array): Promise<void>;
  /** Make a new document of blank pages the active one. `fill` puts in what
   *  the document begins with, through the host's other doors: the document
   *  is not modified by it and its undo history starts after it. The user
   *  is asked first as for `open`. When `fill` rejects, so does `create`,
   *  and the new document is the active one. */
  create(pages: NewDocumentPages, fill?: () => Promise<void>): Promise<void>;
}
