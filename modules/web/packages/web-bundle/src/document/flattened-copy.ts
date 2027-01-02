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

// A flattened copy of the web document: its pages as page objects any editor
// of the format opens and changes, with no HTML behind them. It is made of a
// copy of the document (`documents.withCopy`), so the HTML stays what the
// document is, and nothing of it changes, not even a step to take back
// (ADR 422).

import type { BundleHost, MutationInput } from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

import {
  asFrameTarget,
  flowGroups,
  type WebDiagnostic,
} from "../../../web-model/src";
import { discoverWebFrames } from "../auto-render";
import {
  bakeWebFlowToDocument,
  bakeWebFrameToDocument,
} from "../bake-to-document";
import type { WebEngine } from "../engine-loader";
import { isSourcePart } from "../parts-gc";
import { describeRefusal, loadWebSource } from "../source-part";

const M = defineMessages("web.flattenedCopy", {
  noSource: "the document holds no HTML source",
  nothing: "there is nothing on its pages",
});

export interface FlattenedCopy {
  bytes: Uint8Array;
  /** What did not come over as it is drawn. */
  diagnostics: WebDiagnostic[];
}

/** The document on screen as a flattened Paged project. */
export function flattenedCopy(
  host: BundleHost,
  engine: WebEngine | null,
): Promise<FlattenedCopy> {
  return host.documents.withCopy(async (copy) => {
    const { found } = await discoverWebFrames(copy);
    const diagnostics: WebDiagnostic[] = [];
    const gone: string[] = [];
    for (const { id } of found) {
      const source = await loadWebSource(copy, id);
      const target = asFrameTarget(id);
      if (!source || !target) throw new Error(t(M.noSource));
      const frames = flowGroups(source, target).flatMap((g) => g.frames);
      const out =
        frames.length > 1
          ? await bakeWebFlowToDocument(copy, frames as never, engine)
          : await bakeWebFrameToDocument(copy, id, engine);
      if (!out.baked)
        throw new Error(out.diagnostics[0]?.message ?? t(M.nothing));
      diagnostics.push(...out.diagnostics);
      gone.push(...frames.map((frame) => frame.id));
    }
    if (gone.length === 0) throw new Error(t(M.noSource));
    // The frames go, and their source with them: what is left is drawn once.
    const cleared = await copy.document.mutate({
      op: "batch",
      args: {
        ops: gone.map((frameId) => ({ op: "deleteFrame", args: { frameId } })),
      },
    } as MutationInput);
    if (!cleared.applied) throw new Error(describeRefusal(cleared.error));
    for (const path of await copy.parts.list(""))
      if (isSourcePart(path)) await copy.parts.delete(path);
    return { bytes: await copy.documents.exportPaged(), diagnostics };
  });
}
