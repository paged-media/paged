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

// Editor ADR 1204 (amendment 5) — the copy of an unapplied picture the
// editor keeps beside the document's recovery copy: the layers as a commit
// would store them, without writing any of it to the document.

import { packRuns, unpackRuns, type DraftCopy } from "@paged-media/helpers";

import type { ImageEngine } from "./engine";
import type { ImageSession, SourceImage } from "./session";

/** What the session lends to its draft's copy. */
export interface DraftParts {
  engine(): ImageEngine | null;
  source(): SourceImage | null;
  isOpen(src: SourceImage): boolean;
  /** A number that every edit changes, 0 while the document has it all. */
  revision(): number;
  /** The contents of a smart object are open: the engine holds those. */
  nested(): boolean;
  /** The fold and the engine's running work have ended. */
  settled(): Promise<unknown>;
  /** The layers were replaced: read them, their size, and show them. */
  replaced(): Promise<unknown>;
}

/** The session's verbs for it. */
export interface DraftVerbs {
  draftRevision(): number;
  /** The open picture's layers, null when they cannot be read now. */
  draftLayers(): Promise<Uint8Array[] | null>;
  /** Put `layers` in the open picture's place, to be applied. */
  restoreDraft(layers: Uint8Array[]): Promise<boolean>;
}

export function createDraftVerbs(parts: DraftParts): DraftVerbs {
  return {
    draftRevision: () => parts.revision(),
    async draftLayers() {
      const src = parts.source();
      if (!src?.elementId) return null;
      await parts.settled();
      const engine = parts.engine();
      if (!engine || !parts.isOpen(src) || parts.nested()) return null;
      return parts.revision() === 0 ? null : engine.layersExport();
    },
    async restoreDraft([manifest, ...buffers]) {
      const src = parts.source();
      const engine = parts.engine();
      if (!src?.elementId || !engine || !manifest) return false;
      await engine.layersImport(manifest, buffers);
      if (!parts.isOpen(src)) return false;
      await parts.replaced();
      return parts.isOpen(src);
    },
  };
}

/** `session`'s draft for the editor's recovery copy. `entered` ends once
 *  the picture the context was entered on is taken in. */
export function draftCopyFor(
  session: Pick<ImageSession, keyof DraftVerbs | "onDidChange">,
  entered: () => Promise<unknown>,
): DraftCopy {
  return {
    revision: () => session.draftRevision(),
    async take() {
      const layers = await session.draftLayers();
      return layers && packRuns(layers);
    },
    async restore(bytes) {
      const layers = unpackRuns(bytes);
      await entered();
      return layers !== null && session.restoreDraft(layers);
    },
    onDidChange: (listener) => session.onDidChange(listener),
  };
}
