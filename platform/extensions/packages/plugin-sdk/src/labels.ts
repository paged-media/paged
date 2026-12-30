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

// The labels a plug-in writes (engine ADR 1343 and its amendment 1): never
// another plug-in's. The raw `host.mutate` door is held here to the
// plug-in's own `x-paged:<id>` key, as Protocol 69 holds it; `host.model`'s
// runs carry the plug-in's id to the engine (`paged.runAs`), which holds
// their writes in the plug-ins' namespace to the same key.

import type {
  MutationInput,
  PluginManifest,
  PluginMetadataEnvelope,
} from "@paged-media/plugin-api";

import { escapeLabelValue } from "./object-registry.js";

/** A label as the document keeps it: ASCII only (extensions ADR 347). */
export const labelText = (
  envelope: PluginMetadataEnvelope | null,
): string | null =>
  envelope === null ? null : escapeLabelValue(JSON.stringify(envelope));

/** The label a raw mutation writes that is not the bundle's own key
 *  (batches included); `null` when there is none. */
export function foreignLabelKey(
  m: MutationInput,
  manifest: PluginManifest,
): string | null {
  if (
    m.op === "setPluginMetadata" ||
    m.op === "setDocumentMetadata" ||
    m.op === "setPageMetadata"
  ) {
    return m.args.key === `x-paged:${manifest.id}` ? null : m.args.key;
  }
  if (m.op === "batch") {
    for (const child of m.args.ops) {
      const bad = foreignLabelKey(child, manifest);
      if (bad !== null) return bad;
    }
  }
  return null;
}
