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

// The font registries: session faces, a document's own faces, clearing.
// The bodies of the `CanvasClient` methods of that group; the class holds
// their signatures and documentation and calls these.
// Internal to `@paged-media/client`: not exported from the package index.

import type { FontScope, WorkerToMain } from "../protocol";
import type { CanvasClient } from "../client";
import type { StandInsWanted } from "./api";
import type { ClientCore, EditorShared } from "./core";

/** `CanvasClient.registerFont`. */
export async function registerFont(
  core: ClientCore,
  family: string,
  bytes: Uint8Array,
  style: string | null = null,
  options: { scope?: FontScope } = {},
): Promise<void> {
  const documentScope = (options.scope ?? "document") === "document";
  const face = documentScope ? core.addSessionFace(family, style, bytes) : null;
  // A session face the engine already holds byte for byte (the default
  // family's other faces, asked for again after every load) is not
  // posted again: the engine keeps every registered face for later
  // loads, so each repeat was one more copy of the font in its memory
  // (PAR-2, ADR 248).
  if (documentScope && face === null) return;
  const reply = await postFace(core, family, style, bytes, options.scope, null);
  if (reply.kind !== "fontRegistered") {
    if (face) core.forgetFace(face);
    throw new Error(`unexpected reply: ${reply.kind}`);
  }
}

/** `CanvasClient.registerDocumentFont`. */
export async function registerDocumentFont(
  core: ClientCore,
  family: string,
  bytes: Uint8Array,
  style: string | null = null,
): Promise<WorkerToMain> {
  const owner = core.openDocId;
  // A face asked for during a load is for the document that was open
  // when it was asked for; once the load has settled, that may be gone.
  while (core.loading) await core.loading.catch(() => undefined);
  if (owner === null)
    throw new Error("no document is open to give the face to");
  if (core.openDocId !== owner) {
    throw new Error("the document the face was given for has closed");
  }
  // Engine ADR 1396 — the engine keeps the face for this document alone:
  // no other open document lays out with it, and a load that replaces this
  // document, or its close, drops it.
  return postFace(core, family, style, bytes, "document", owner);
}

/** Editor ADR 1250, decision 5 — a face goes to the engine as bytes, on the
 *  binary door (the JSON envelope peaks at about 30 times the face's size).
 *  `doc` null: a session face. */
function postFace(
  core: ClientCore,
  family: string,
  style: string | null,
  bytes: Uint8Array,
  scope: FontScope | undefined,
  doc: string | null,
): Promise<WorkerToMain> {
  const copy = bytes.slice();
  return core.postDirect(
    {
      op: "registerFont",
      family,
      style,
      bytes: copy,
      scope: scope ?? null,
      doc,
    },
    [copy.buffer],
  );
}

/** Register the stand-in faces the engine asked for (engine ADR 1585), as
 *  faces of the session: the text that wants them is set again. One that
 *  cannot be had leaves it in the default face. */
export function registerStandIns(
  shared: EditorShared,
  faces: StandInsWanted["faces"],
): void {
  const { standInFace, root } = shared;
  if (!standInFace) return;
  const arriving = faces.map(async ({ family, style }) => {
    const face = await standInFace(family, style);
    if (face) await registerFont(root, family, face.bytes, face.style);
  });
  const all = Promise.allSettled([shared.standIns, ...arriving]).then(() => {
    if (shared.standIns === all) shared.standIns = null;
  });
  shared.standIns = all;
}

/** `CanvasClient.clearFontRegistry`. */
export async function clearFontRegistry(
  client: CanvasClient,
  options: { scope?: FontScope } = {},
): Promise<void> {
  const reply = await client.send({
    kind: "clearFontRegistry",
    payload: options.scope ? { scope: options.scope } : null,
  });
  if (reply.kind !== "fontRegistryCleared") {
    throw new Error(`unexpected reply: ${reply.kind}`);
  }
}
