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

// The document's page items with the labels paged.data gave them, as a test
// reads them back.

import type { ElementId } from "@paged-media/plugin-api";

import { BINDING_KEY, parseEnvelope } from "../../data-host-model/src";

type TreeNode = {
  kind: string;
  id?: ElementId | null;
  children?: readonly TreeNode[];
  pluginMetadata?: readonly { key: string; value: string }[];
};

/** One page item, with the page it sits on (document order) and its label. */
export interface RecordedElement {
  element: ElementId;
  page: number;
  /** The envelope's `data`, or null when the item carries no label of ours. */
  data: Record<string, unknown> | null;
}

/** Every page item of the document in page order, with our label decoded. */
export function documentElements(
  tree: readonly TreeNode[],
  key: string = BINDING_KEY,
): RecordedElement[] {
  const out: RecordedElement[] = [];
  let page = -1;
  const items = (nodes: readonly TreeNode[]) => {
    for (const n of nodes) {
      if (n.id) {
        const entry = n.pluginMetadata?.find((m) => m.key === key);
        const env = entry ? parseEnvelope(entry.value) : null;
        const data =
          env && env.data && typeof env.data === "object"
            ? (env.data as Record<string, unknown>)
            : null;
        out.push({ element: n.id, page, data });
      }
      if (n.children) items(n.children);
    }
  };
  const walk = (nodes: readonly TreeNode[]) => {
    for (const n of nodes) {
      if (n.kind === "Page") {
        page += 1;
        items(n.children ?? []);
      } else if (n.children) {
        walk(n.children);
      }
    }
  };
  walk(tree);
  return out;
}
