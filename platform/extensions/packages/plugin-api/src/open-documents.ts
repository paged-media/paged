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

// The open documents as a bundle sees them (extensions ADR 1117, editor ADR
// 1250). Every door of `BundleHost` addresses the document on screen, the
// ACTIVE one. A host that holds several open says which that is, says when
// it changes, and keeps a bundle's work on the document it began in.
// Re-exported from host.ts.

import type { BundleHost } from "./host.js";
import type { Disposable } from "./host.js";
import type { PageId } from "./wire.js";

/** W-22 — what `document.onDidOpen` reports: the active document's page
 *  structure, a clonable snapshot of the engine's load reply. */
export interface DocumentOpenedEvent {
  /** The engine's id for the loaded document. */
  docId: string;
  pageCount: number;
  /** Page ids in document order. */
  pageIds: PageId[];
  /** Per-page `[width, height]` in points, the same order as `pageIds`. */
  pageSizesPt: [number, number][];
  /** The user came back to a document that was active before and stayed
   *  open meanwhile. What a bundle does once per document (a migration, a
   *  notice) is done; what it holds in memory for the active document is
   *  read again as for any other. */
  returning?: true;
}

/** What `document.onDidChangeActive` reports. */
export interface ActiveDocumentChange {
  /** The document on screen now; null when none is open. */
  docId: string | null;
  /** The one before it: still open behind, or closed or replaced. */
  previousId: string | null;
}

/** Which document is on screen: the part of `host.document` a bundle that
 *  keeps state per document keys it by. */
export interface ActiveDocumentSurface {
  /**
   * The engine's id of the document on screen; null when none is open. It
   * names one load: the same file opened twice has two ids. Element ids are
   * NOT unique across documents (two copies of one template share them), so
   * state kept for an element of a document is kept under both.
   *
   * Gated on `capabilities.document.read`. Probe
   * `supports("document.active@1")`.
   */
  activeId(): string | null;
  /**
   * The document on screen changed: one opened, the user switched to
   * another open one, or the last one closed. Fires after the doors address
   * the new document and before `onDidOpen`, so state kept by id can be put
   * in place first. A bundle that simply starts over with each document
   * needs only `onDidOpen`, which fires for a switch too.
   *
   * Gated like {@link activeId}.
   */
  onDidChangeActive(listener: (e: ActiveDocumentChange) => void): Disposable;
}

/** A copy of the document on screen that is never shown. */
export interface DocumentCopies {
  /**
   * Work on a copy of the document on screen: what is delivered is made of
   * the document without a step, a mark or a page of it changing (its pages
   * flattened, a file with records merged in). The copy is this host with
   * its document doors on the copy, `documents.exportPaged` and `exportPdf`
   * included. It is not listed among the open documents, asks nothing about
   * unsaved work, and is gone once `work` has settled; its doors refuse from
   * then on, and so does everything after the document it was made in.
   *
   * Gated on `capabilities.documents.export`. Probe
   * `supports("documents.copy@1")`; without it the promise rejects.
   */
  withCopy<T>(work: (copy: BundleHost) => Promise<T>): Promise<T>;
}

/** The host's door to one open document. */
export interface DocumentsDoor {
  /**
   * This host with its document doors (`document`, `parts`, `selection`,
   * `rendering` and `media`'s reads and writes, `text`, `assets`) kept on the open
   * document `docId`, whichever is on screen: what a piece of work that
   * outlasts an await writes through, so its result lands in the document
   * it was begun in. Everything else is this host's.
   *
   * ```ts
   * const id = host.document.activeId();
   * const here = (id && host.forDocument(id)) || host;
   * const traced = await trace(await here.parts.read(path));
   * await here.document.mutate(place(traced));
   * ```
   *
   * Once that document is closed or replaced its doors refuse: a write
   * answers `{ applied: false }`, a read rejects. `null` when no document
   * of that id is open, and under a host that cannot keep one
   * (`supports("document.forDocument@1")` is false).
   */
  forDocument(docId: string): BundleHost | null;
}
