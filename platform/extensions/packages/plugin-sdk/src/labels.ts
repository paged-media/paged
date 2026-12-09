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

// The labels a plug-in writes (engine ADR 1343 and its amendment 1): its own
// `x-paged:<id>` one, and the document's plain labels only when its manifest
// states `capabilities.document.labels`. Never another plug-in's. One rule
// for both write doors: `host.mutate` checks it here, `host.model`'s runs
// carry it to the engine (`paged.runAs`), which holds them to it.

import type { MutationInput, PluginManifest } from "@paged-media/plugin-api";
import type { ActsFor } from "./script-bridge.js";

/** Who the bundle's model runs act for. */
export function actsFor(manifest: PluginManifest): ActsFor {
  return {
    plugin: manifest.id,
    labels: manifest.capabilities?.document?.labels === true,
  };
}

/** The label a raw mutation writes that the bundle may not: another
 *  plug-in's, or a plain one without the stated permission (batches
 *  included); `null` when there is none. */
export function foreignLabelKey(
  m: MutationInput,
  manifest: PluginManifest,
): string | null {
  if (
    m.op === "setPluginMetadata" ||
    m.op === "setDocumentMetadata" ||
    m.op === "setPageMetadata"
  ) {
    const key = m.args.key;
    if (key === `x-paged:${manifest.id}`) return null;
    const plain = !key.startsWith("x-paged:");
    return plain && actsFor(manifest).labels ? null : key;
  }
  if (m.op === "batch") {
    for (const child of m.args.ops) {
      const bad = foreignLabelKey(child, manifest);
      if (bad !== null) return bad;
    }
  }
  return null;
}
