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

// D-26 — the DOCUMENTS door (`host.documents`): serialize the active
// document / replace it with plugin-built bytes. The doors THROW on an
// undeclared use in 'enforce' (a manifest bug) and warn+proceed in 'warn',
// like nativeDocument. The unsaved-edits prompt is the BACKEND's (host UI);
// the SDK passes the requester from the manifest so the prompt names the
// bundle, and copies the bytes so a host that transfers buffers cannot
// detach the caller's array.

import type {
  DocumentsSurface,
  OpenDocumentResult,
} from "@paged-media/plugin-api";

import type { RequireDeclared } from "./doors-data-actions.js";
import { exportPdfSession } from "./doors-pdf-export.js";

/**
 * D-26 — the backend the editor injects to back `host.documents`. The SDK
 * owns the capability gate (`capabilities.documents.export` / `.open`); the
 * backend owns the IO AND the unsaved-edits decision: `open` must ask the
 * user (host UI) before discarding a dirty active document and answer
 * `{ opened: false, reason: "declined" }` when they keep it. `requester`
 * is filled by the SDK from the calling bundle's manifest (not from the
 * plugin's arguments), so the prompt can name who is asking. No backend →
 * both doors reject and `supports("documents.open@1")` /
 * `supports("documents.exportPaged@1")` are false.
 */
export interface DocumentsBackend {
  exportPaged(): Promise<Uint8Array>;
  open(
    bytes: Uint8Array,
    request: {
      name: string | null;
      requester: { id: string; name: string };
    },
  ): Promise<OpenDocumentResult>;
}

/** The door for one bundle; `send` reaches the editor's engine client. */
export function createDocumentsSurface(
  backend: DocumentsBackend | undefined,
  manifest: {
    id: string;
    name: string;
    capabilities?: { documents?: { export?: boolean; open?: boolean } };
  },
  requireDeclared: RequireDeclared,
  send: Parameters<typeof exportPdfSession>[0],
): Omit<DocumentsSurface, "withCopy"> {
  const granted = (dir: "export" | "open"): boolean =>
    manifest.capabilities?.documents?.[dir] === true;
  return {
    // The PDF export door: the engine's export session over the editor's
    // client, no backend needed (`doors-pdf-export.ts`, the one loop).
    async exportPdf(pdfOptions, hooks) {
      requireDeclared(
        granted("export"),
        "documents.exportPdf",
        "capabilities.documents.export must be declared",
      );
      return exportPdfSession(send, pdfOptions, hooks);
    },
    async exportPaged() {
      requireDeclared(
        granted("export"),
        "documents.exportPaged",
        "capabilities.documents.export must be declared",
      );
      if (!backend) {
        throw new Error(
          "host.documents.exportPaged: the host wired no documents backend " +
            '(supports("documents.exportPaged@1") is false)',
        );
      }
      return backend.exportPaged();
    },
    async open(bytes, opts) {
      requireDeclared(
        granted("open"),
        "documents.open",
        "capabilities.documents.open must be declared",
      );
      if (!backend) {
        throw new Error(
          "host.documents.open: the host wired no documents backend " +
            '(supports("documents.open@1") is false)',
        );
      }
      if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
        throw new Error(
          "host.documents.open: bytes must be a non-empty Uint8Array",
        );
      }
      const name =
        typeof opts?.name === "string" && opts.name.trim() !== ""
          ? opts.name.trim()
          : null;
      return backend.open(bytes.slice(), {
        name,
        requester: { id: manifest.id, name: manifest.name },
      });
    },
  };
}
