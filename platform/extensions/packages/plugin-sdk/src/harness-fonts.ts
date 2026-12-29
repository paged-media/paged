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

// The faces a headless host gives its engine (ADR 330, ADR 1119).
//
// A document face lives as long as its document. The engine keeps ONE
// document font registry, seeds every later load from it and can only empty
// it whole, so the harness client keeps what is in it: each face with the
// document it belongs to (`null`: the session's, every face not given
// through `registerDocumentFont`). Before a load the registry is rebuilt
// without the open document's faces, so the next document never lays out
// with them; a load that fails gives them back.

import type { WorkerToMain } from "@paged-media/plugin-api";

import type { HeadlessCanvasWorker } from "./wasm-loader.js";

/** A face the host serves its documents (`HeadlessHost.registerFonts`). */
export interface HostFace {
  family: string;
  /** `null` serves every style no other face of the family does. */
  style: string | null;
  /** The font file. */
  bytes: Uint8Array;
}

/** One face in the engine's document font registry, as the harness client
 *  sent it: `owner` is the document it was given for, `null` the session. */
export interface LedgerFace {
  family: string;
  style: string | null;
  bytes: number[] | Uint8Array;
  owner: string | null;
}

export interface FontLedger {
  /** Send a face; it is in the ledger when the engine took it
   *  (`fontRegistered`). */
  add(face: LedgerFace): WorkerToMain;
  /** Take every document's faces out of the engine, and answer them. */
  dropDocuments(): LedgerFace[];
  /** Keep the ledger in step with a message the engine answered. */
  note(kind: string, payload: unknown, reply: WorkerToMain): void;
}

const documentScope = (payload: unknown): boolean =>
  ((payload as { scope?: string } | null | undefined)?.scope ?? "document") ===
  "document";

export function createFontLedger(
  worker: HeadlessCanvasWorker,
  nextSeq: () => number,
  dispatch: (kind: string, payload?: unknown) => WorkerToMain,
): FontLedger {
  const registry: LedgerFace[] = [];

  const send = ({ family, style, bytes }: LedgerFace): WorkerToMain =>
    bytes instanceof Uint8Array && worker.registerFontDirect
      ? (JSON.parse(
          worker.registerFontDirect(
            nextSeq(),
            family,
            style,
            bytes,
            "document",
          ),
        ) as WorkerToMain)
      : dispatch("registerFont", {
          family,
          style,
          bytes: Array.from(bytes),
          scope: "document",
        });

  const add = (face: LedgerFace): WorkerToMain => {
    const reply = send(face);
    if (reply.kind === "fontRegistered") registry.push(face);
    return reply;
  };

  return {
    add,
    dropDocuments() {
      const dropped = registry.filter((f) => f.owner !== null);
      if (dropped.length === 0) return dropped;
      const keep = registry.filter((f) => f.owner === null);
      registry.length = 0;
      dispatch("clearFontRegistry");
      for (const face of keep) add(face);
      return dropped;
    },
    note(kind, payload, reply) {
      if (!documentScope(payload)) return;
      if (kind === "registerFont" && reply.kind === "fontRegistered") {
        const p = payload as {
          family: string;
          style?: string | null;
          bytes: number[];
        };
        registry.push({
          family: p.family,
          style: p.style ?? null,
          bytes: p.bytes,
          owner: null,
        });
      } else if (
        kind === "clearFontRegistry" &&
        reply.kind === "fontRegistryCleared"
      ) {
        registry.length = 0;
      }
    },
  };
}
