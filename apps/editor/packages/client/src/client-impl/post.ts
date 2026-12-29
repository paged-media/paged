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

// A message to the worker, past everything `CanvasClient.send` waits for: a
// document that replaces another, a picture too large to read, a face the
// registry has to know.

import type { MainToWorkerKind, WorkerToMain } from "../protocol";
import type { ClientCore } from "./core";
import { SVG_IMPORT_MAX_BYTES, svgTooLarge } from "./support";

export async function postNow(
  core: ClientCore,
  kind: MainToWorkerKind,
): Promise<WorkerToMain> {
  if (kind.kind === "loadDocument" || kind.kind === "newBlankDocument") {
    return core.replacingDocument(
      () => core.post(kind),
      (reply) => reply.kind === "documentLoaded",
    );
  }
  if (
    kind.kind === "requestSvgImport" &&
    kind.payload.bytes.length > SVG_IMPORT_MAX_BYTES
  ) {
    return svgTooLarge(kind.payload.bytes.length);
  }
  const face = core.noteFontRegistry(kind);
  const reply = await core.post(kind);
  if (face && reply.kind !== "fontRegistered") core.forgetFace(face);
  return reply;
}
